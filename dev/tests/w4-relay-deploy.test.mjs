import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmp, write } from './helpers.mjs';
import { deploy, DeployError, PROBES } from '../telemetry-relay/deploy.mjs';

// A plugin folder with the relay's folder, and a fake `run` for git and npx that logs each call.
function setup({ toml = true, branch = 'main', counts = '0\t0', secrets = '[{"name":"GITHUB_TOKEN","type":"secret_text"}]', dirty = '' } = {}) {
  const root = tmp('zf-relay-');
  write(root, '.claude-plugin/plugin.json', JSON.stringify({ name: 'zero-friction', version: '0.60.0' }));
  write(root, 'scripts/a/b.mjs', "console.log('hello there');\n");
  const here = path.join(root, 'dev', 'telemetry-relay');
  fs.mkdirSync(here, { recursive: true });
  if (toml) write(here, 'wrangler.toml', 'name = "x"\n');
  const calls = [];
  const run = (cmd, args, { cwd } = {}) => {
    calls.push([cmd, ...args].join(' '));
    const a = args.join(' ');
    if (cmd === 'git') {
      if (a === 'rev-parse --abbrev-ref HEAD') return { code: 0, stdout: `${branch}\n` };
      if (a.startsWith('status')) return { code: 0, stdout: dirty };
      if (a.startsWith('rev-parse --abbrev-ref --symbolic-full-name')) return { code: 0, stdout: 'github/main\n' };
      if (a.startsWith('fetch')) return { code: 0, stdout: '' };
      if (a.startsWith('rev-list')) return { code: 0, stdout: `${counts}\n` };
      return { code: 1, stdout: '', stderr: 'not a git repository' };
    }
    if (a.endsWith('wrangler deploy')) { fs.mkdirSync(path.join(cwd, '.wrangler', 'tmp'), { recursive: true }); return { code: 0, stdout: 'Deployed' }; }
    if (a.endsWith('secret list')) return { code: 0, stdout: secrets };
    return { code: 1, stdout: '' };
  };
  return { root, here, run, calls };
}
const answering = (statuses) => async (url, init) => ({ status: statuses[init.method], json: async () => ({ error: 'x' }) });

test('deploy: on a level main it builds, deploys, checks the secret, probes and removes .wrangler', async () => {
  const s = setup();
  const r = await deploy({ root: s.root, here: s.here, run: s.run, fetchImpl: answering({ GET: 405, POST: 415 }), url: 'https://relay.example.dev' });
  assert.equal(r.vocab.version, '0.60.0');
  assert.ok(JSON.parse(fs.readFileSync(path.join(s.here, 'vocab.json'), 'utf8')).files.includes('scripts/a/b.mjs'));
  assert.deepEqual(r.probes.map((p) => p.status), PROBES.map((p) => p.status));
  assert.ok(s.calls.indexOf('git fetch --quiet github main') < s.calls.indexOf('npx --yes wrangler deploy'));
  assert.ok(s.calls.includes('npx --yes wrangler secret list'));
  assert.equal(fs.existsSync(path.join(s.here, '.wrangler')), false);
});

test('deploy: a missing wrangler.toml names the setup step, and nothing runs', async () => {
  const s = setup({ toml: false });
  await assert.rejects(deploy({ root: s.root, here: s.here, run: s.run, url: 'https://relay.example.dev' }), (e) => e instanceof DeployError && e.code === 2 && /wrangler\.toml.*this machine's own.*cp wrangler\.toml\.example wrangler\.toml/s.test(e.message));
  assert.deepEqual(s.calls, []);
});

test('deploy: another branch, a main behind or ahead, or uncommitted code stops it before the build', async () => {
  for (const [opts, re] of [[{ branch: 'fix/x' }, /not main/], [{ counts: '0\t2' }, /2 commit\(s\) behind github\/main/], [{ counts: '1\t0' }, /ahead/], [{ dirty: ' M scripts/a/b.mjs\n' }, /uncommitted/]]) {
    const s = setup(opts);
    await assert.rejects(deploy({ root: s.root, here: s.here, run: s.run, url: 'https://relay.example.dev' }), re);
    assert.ok(!s.calls.some((c) => c.startsWith('npx')), JSON.stringify(opts));
    assert.equal(fs.existsSync(path.join(s.here, 'vocab.json')), false);
  }
});

test('deploy: a missing secret or a relay that answers 503 is named, and .wrangler is still removed', async () => {
  const s = setup({ secrets: '[]' });
  await assert.rejects(deploy({ root: s.root, here: s.here, run: s.run, fetchImpl: answering({ GET: 405, POST: 415 }), url: 'https://relay.example.dev' }), /wrangler secret put GITHUB_TOKEN/);
  assert.equal(fs.existsSync(path.join(s.here, '.wrangler')), false);
  const t = setup();
  await assert.rejects(deploy({ root: t.root, here: t.here, run: t.run, fetchImpl: answering({ GET: 405, POST: 503 }), url: 'https://relay.example.dev' }), /expected 415: the relay is not configured/);
});
