#!/usr/bin/env node
// Deploys the relay after a release, in one step: checks that this clone is on main and level with its remote, builds
// vocab.json (build.mjs), runs `wrangler deploy`, checks that the GITHUB_TOKEN secret is set, probes the endpoint and
// removes the .wrangler/ folder wrangler leaves here. wrangler.toml is this machine's own (not in the repository):
// without it the script names the one-time setup (README.md here, "Deploy").
//   node dev/telemetry-relay/deploy.mjs [--url <https address>] [--no-fetch] [--releases <n>]
//   --url       the address to probe (default: telemetry.endpoint of the plugin's config template)
//   --no-fetch  compare with the remote as last fetched, without fetching (offline)
// Exit 0 deployed and answering as expected, 1 a step failed (named), 2 not ready to deploy (branch, remote, config).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildHistoryVocabulary, DEFAULT_RELEASES } from './build.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

// What the worker answers to the probes (worker.mjs `handle`): a GET is refused with 405; a POST that is not JSON
// with 415, which it checks only once GITHUB_TOKEN and SEEN are there (503 "relay not configured" otherwise). Neither
// probe reaches GitHub or counts against the address's daily cap.
export const PROBES = [
  { name: 'GET', init: { method: 'GET' }, status: 405 },
  { name: 'POST text/plain', init: { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'probe' }, status: 415 },
];

export class DeployError extends Error {
  constructor(message, code = 1) { super(message); this.code = code; }
}

const defaultRun = (cmd, args, { cwd } = {}) => {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' && cmd === 'npx', stdio: ['ignore', 'pipe', 'pipe'] });
  return { code: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || (r.error ? String(r.error.message) : '') };
};

export function endpointOf(root = ROOT) {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'config', 'templates', 'config.json'), 'utf8')).telemetry?.endpoint || ''; } catch { return ''; }
}

// Returns { vocab, url, probes, steps } or throws DeployError.
export async function deploy({ root = ROOT, here = HERE, run = defaultRun, fetchImpl = globalThis.fetch, url = '', fetch: doFetch = true, releases = DEFAULT_RELEASES, log = () => {} } = {}) {
  const steps = [];
  const step = (s) => { steps.push(s); log(s); };
  if (!fs.existsSync(path.join(here, 'wrangler.toml'))) {
    throw new DeployError(`no wrangler.toml in ${here}: it is this machine's own and not in the repository. Set it up once (README.md here, "Deploy", step 3): cp wrangler.toml.example wrangler.toml, then npx wrangler kv namespace create SEEN and put the printed id in it.`, 2);
  }
  const git = (...args) => run('git', args, { cwd: root });
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
  if (branch !== 'main') throw new DeployError(`on branch ${branch || '(none)'}, not main: the relay is deployed from the released main (git switch main).`, 2);
  if (git('status', '--porcelain', '--', 'scripts', 'hooks', 'workflows', 'dev/telemetry-relay', '.claude-plugin').stdout.trim()) {
    throw new DeployError('uncommitted changes in the plugin\'s code or the relay: deploy from a clean main (git status).', 2);
  }
  let upstream = git('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}').stdout.trim();
  if (!upstream) { const remote = git('remote').stdout.split('\n')[0]?.trim(); upstream = remote ? `${remote}/main` : ''; }
  if (!upstream) throw new DeployError('main has no remote to compare with.', 2);
  if (doFetch) {
    const [remote, ...rest] = upstream.split('/');
    const f = git('fetch', '--quiet', remote, rest.join('/'));
    if (f.code !== 0) throw new DeployError(`git fetch ${remote} failed (${(f.stderr || '').trim().split('\n').pop() || 'no output'}); run again with --no-fetch to compare with the last fetch.`, 2);
  }
  const counts = git('rev-list', '--left-right', '--count', `HEAD...${upstream}`).stdout.trim().split(/\s+/).map(Number);
  if (counts.length !== 2 || counts.some(Number.isNaN)) throw new DeployError(`could not compare main with ${upstream}.`, 2);
  if (counts[1]) throw new DeployError(`main is ${counts[1]} commit(s) behind ${upstream}: git pull --ff-only, then deploy.`, 2);
  if (counts[0]) throw new DeployError(`main is ${counts[0]} commit(s) ahead of ${upstream}: the relay should accept what is released, so push or reset first.`, 2);
  step(`main level with ${upstream}`);

  const vocab = buildHistoryVocabulary(root, { releases });
  fs.writeFileSync(path.join(here, 'vocab.json'), JSON.stringify(vocab));
  step(`vocab.json built from ${vocab.version} (${vocab.releases.length} release(s), ${vocab.files.length} files, ${vocab.words.length} words)`);

  try {
    const d = run('npx', ['--yes', 'wrangler', 'deploy'], { cwd: here });
    if (d.code !== 0) throw new DeployError(`wrangler deploy failed: ${(d.stderr || d.stdout).trim().split('\n').slice(-3).join(' ')}`);
    step('wrangler deploy done');
    const s = run('npx', ['--yes', 'wrangler', 'secret', 'list'], { cwd: here });
    let names = [];
    try { names = JSON.parse(s.stdout).map((x) => x.name); } catch { names = /GITHUB_TOKEN/.test(s.stdout) ? ['GITHUB_TOKEN'] : []; }
    if (s.code !== 0) throw new DeployError(`wrangler secret list failed: ${(s.stderr || s.stdout).trim().split('\n').pop()}`);
    if (!names.includes('GITHUB_TOKEN')) throw new DeployError('the GITHUB_TOKEN secret is not set: npx wrangler secret put GITHUB_TOKEN (README.md here, "Deploy", step 2 for the token).');
    step('secret GITHUB_TOKEN set');

    const target = url || endpointOf(root);
    if (!/^https:\/\//.test(target)) throw new DeployError('no https address to probe: pass --url.');
    const probes = [];
    for (const p of PROBES) {
      let status = 0; let error = '';
      try {
        const res = await fetchImpl(target, { ...p.init, redirect: 'error', signal: AbortSignal.timeout(15000) });
        status = res.status;
        if (status !== p.status) error = String((await res.json().catch(() => ({}))).error || '');
      } catch (e) { error = String(e.cause?.code || e.message); }
      probes.push({ probe: p.name, status, expected: p.status });
      if (status !== p.status) throw new DeployError(`probe ${p.name} ${target}: ${status || 'no answer'}${error ? ` (${error})` : ''}, expected ${p.status}${status === 503 ? ': the relay is not configured (GITHUB_TOKEN or the SEEN namespace)' : ''}.`);
    }
    step(`probes answered ${probes.map((p) => `${p.probe} ${p.status}`).join(', ')}`);
    return { vocab, url: target, probes, steps };
  } finally {
    fs.rmSync(path.join(here, '.wrangler'), { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const val = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  try {
    const r = await deploy({ url: val('--url') || '', fetch: !args.includes('--no-fetch'), releases: val('--releases') !== undefined ? Number(val('--releases')) : DEFAULT_RELEASES, log: (s) => console.log(`- ${s}`) });
    console.log(`Relay at ${r.url} deployed from ${r.vocab.version}.`);
  } catch (e) {
    console.error(`zero-friction relay: ${e.message}`);
    process.exit(e instanceof DeployError ? e.code : 1);
  }
}
