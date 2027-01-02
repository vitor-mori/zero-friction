#!/usr/bin/env node
// Opens a pull request (made in the cloud, by a colleague, on another machine) on this machine, ready to look at: its
// branch in a folder of its own, dependencies installed, the folder in the person's editor, its playground or Storybook
// running and that page in their browser. Only when the person asks: it opens windows on their screen.
//
//   open-pr.mjs <number | url | branch> [--serve <name,...>] [--skip editor,install,serve,page] [--run-code]
//               [--restart] [--timeout <s>] [--json]
//
// 1. The branch: a number or URL is read with `gh` (GitHub) or bitbucket.mjs (Bitbucket, with its token); a branch name
//    needs neither. A GitHub pull request from a fork, or whose branch is gone, is taken from refs/pull/<n>/head.
// 2. The folder: the checkout that already has the branch, brought up to date only when that loses nothing (no local
//    change, a fast-forward); else a new worktree on that same branch, so a push from it reaches the pull request. The
//    checkout it runs in is never switched.
// 3. Install, when the folder is new, has no node_modules, was left without its install, moved in the update, or its
//    lockfile is not the one of its last install (new commits from elsewhere): worktree.install, else the lockfile's.
// 4. The server, through serve.mjs: --serve, else the first playground, else Storybook; with no ui config, the
//    package.json script that runs `storybook dev`. A server serve.mjs started is restarted with --restart, and after
//    an install (a running dev server keeps the old dependencies); one it did not start is left as it is.
// 5. The page, through open-page.mjs. Run again, it brings the folder to the pull request's latest commits.
// Install and server run the project's code. They wait for --run-code, given after the person's yes, unless the code is
// the person's own (isOwn): every commit past the default branch has their git email, and a GitHub pull request was also
// opened by their account; there the commits of a cloud session (noreply@anthropic.com) count as theirs. An email can be
// forged, so on Bitbucket and for a branch name this stops accidents, not an attacker. Until then no git hook of the
// branch runs either, and the editor and browser commands never come from the branch's config.
// One step that fails does not stop the ones that do not need it. Exit 0 all done; 1 a step failed; 2 usage, or the
// pull request was not found; 3 a server is still starting (run it again); 4 waiting for --run-code.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, isMain, list } from '../lib/args.mjs';
import { loadConfig, gitRoot } from '../lib/config.mjs';
import { git, tryGit, gitNet, sh } from '../lib/run.mjs';
import { createWorktree, installCommandFor, defaultBranch, hooksOff } from '../lib/worktree-create.mjs';
import { listWorktreeEntries, mainCheckoutRoot } from '../lib/worktree-paths.mjs';
import { currentPorts } from '../delivery/ports.mjs';
import { unitsOf, waves } from '../ui/serve/units.mjs';
import { serve, restart, DEFAULT_TIMEOUT_S } from '../ui/serve.mjs';
import { openEditor } from './open-editor.mjs';

const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const STEPS = ['editor', 'install', 'serve', 'page'];
class NotFound extends Error {}

// { number, repo } for a pull request's number or URL (repo "owner/name", lower case, only from a URL), null for a branch.
export function parseRef(text) {
  const t = String(text).trim();
  const url = t.match(/^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/(?:pull|pull-requests)\/(\d+)(?:[/?#].*)?$/i);
  if (url) return { number: Number(url[2]), repo: url[1].toLowerCase() };
  const n = t.match(/^#?(\d+)$/);
  return n ? { number: Number(n[1]), repo: '' } : null;
}

// "owner/name" of a remote address, lower case: git@host:owner/name.git, https://host/owner/name, ssh://git@host/owner/name.
export const repoOfRemote = (url) => String(url || '').trim().replace(/\/$/, '').replace(/\.git$/, '').split(/[/:]/).slice(-2).join('/').toLowerCase();

// { repo, host } for gh: the repository the branch is fetched from, which in a clone of a fork is not gh's own pick. The
// host only when it is a GitHub server of a company.
function ghRepo(remote) {
  const host = String(remote).match(/(?:@|\/\/)(?:[^@/]*@)?([\w.-]+\.[a-z]+)[:/]/i)?.[1]?.toLowerCase() || '';
  const own = host && !/(^|\.)github\.com$/.test(host) ? host : '';
  return { repo: [own, repoOfRemote(remote)].filter(Boolean).join('/'), host: own };
}

// { ok, out, err }: err is the last line of stderr, else of stdout (a tool that prints its failure there), else the exit.
export const runTool = (bin, args, cwd) => {
  const r = spawnSync(bin, args, { cwd, encoding: 'utf8', timeout: 30000, windowsHide: true });
  const last = (t) => String(t || '').trim().split('\n').slice(-1)[0];
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: r.error?.code === 'ENOENT' ? `${bin} not found` : last(r.stderr) || last(r.error?.message) || last(r.stdout) || (r.status ? `exit code ${r.status}` : '') };
};

// What the host says of a pull request: { number, url, title, state, branch, fork, mine, login }.
export function readPr(number, { root, remote, tool = runTool }) {
  const byBranch = 'Pass the branch name instead of the number: it needs no sign-in.';
  if (/bitbucket\.org/i.test(remote)) {
    const r = tool(process.execPath, [path.join(SCRIPTS, 'delivery', 'bitbucket.mjs'), 'pr-get', String(number), '--json'], root);
    if (!r.ok) throw new NotFound(`Could not read pull request ${number} on Bitbucket (${r.err}). ${byBranch}`);
    const p = JSON.parse(r.out);
    return { number, url: p.url, title: p.title, state: p.state, branch: p.source, fork: !!p.sourceRepo && p.sourceRepo.toLowerCase() !== repoOfRemote(remote) };
  }
  const { repo, host } = ghRepo(remote);
  const r = tool('gh', ['pr', 'view', String(number), '--repo', repo, '--json', 'number,url,title,state,headRefName,isCrossRepository,author'], root);
  if (!r.ok) throw new NotFound(`Could not read pull request ${number} with gh (${r.err}). ${byBranch}`);
  const p = JSON.parse(r.out);
  const me = tool('gh', ['api', 'user', '--jq', '.login', ...(host ? ['--hostname', host] : [])], root);
  return { number, url: p.url, title: p.title, state: p.state, branch: p.headRefName, fork: !!p.isCrossRepository, mine: !p.isCrossRepository && me.ok && !!me.out && me.out === p.author?.login, login: me.out };
}

// Whether all the code past the default branch is the person's own (the header says how). `refs`: the pull request's
// commits, and the local branch when there is one. A local branch proves nothing: a first run of this script makes one.
export function isOwn(root, pr, refs, config) {
  if (pr?.fork || pr?.mine === false) return false;
  const base = `refs/remotes/origin/${defaultBranch(root, config)}`;
  const me = (tryGit(['config', 'user.email'], root) || '').toLowerCase();
  const emails = tryGit(['log', '--format=%ae', ...refs, '--not', base], root);
  if (!me || emails === null) return false;
  const mine = (e) => e === me || (!!pr?.mine && (e === 'noreply@anthropic.com' || e.endsWith(`+${pr.login.toLowerCase()}@users.noreply.github.com`)));
  return emails.toLowerCase().split('\n').filter(Boolean).every(mine);
}

// Brings the branch here: { branch, start } (start: the remote copy it is compared with and created from).
export function fetchBranch(root, { branch, number, fork, github }, net = gitNet) {
  if (branch && tryGit(['check-ref-format', `refs/heads/${branch}`], root) === null) throw new NotFound(`Not a branch name: ${branch}`);
  if (fork && !github) throw new NotFound(`Pull request ${number} comes from a fork, and Bitbucket keeps its branch only there: clone the fork and run this with the branch name.`);
  if (!fork && net(['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], root) !== null) return { branch, start: `origin/${branch}` };
  if (number && github && net(['fetch', '--quiet', '--no-tags', 'origin', `+refs/pull/${number}/head:refs/remotes/origin/pr/${number}`], root) !== null) return { branch: `pr-${number}`, start: `refs/remotes/origin/pr/${number}` };
  throw new NotFound(`Could not fetch ${branch || `pull request ${number}`} from origin: no such branch there, or no network or access.`);
}

// Moves the folder's branch to `start` when nothing is lost: { moved, note }.
export function update(wt, start, own) {
  const [ahead, behind] = git(['rev-list', '--left-right', '--count', `HEAD...${start}`], wt).split(/\s+/).map(Number);
  if (!behind) return { moved: false, note: ahead ? `${ahead} local commit(s) not pushed yet` : '' };
  const why = ahead ? `it has ${ahead} commit(s) of its own` : git(['status', '--porcelain', '--untracked-files=no'], wt) ? 'it has uncommitted changes' : '';
  if (!why && tryGit([...hooksOff(own), 'merge', '--ff-only', '--quiet', start], wt) !== null) return { moved: true, note: `updated by ${behind} commit(s)` };
  return { moved: false, behind, note: `NOT up to date: ${behind} commit(s) behind the pull request, left as it is because ${why || 'git could not fast-forward it'}` };
}

// Left in the worktree's own git folder while an install is owed: one that waits for the person's yes, or that failed.
const owedFile = (wt) => path.join(tryGit(['rev-parse', '--absolute-git-dir'], wt), 'zf-install-owed');

// The lockfiles' hash at the last install, kept in the worktree's own git folder: a branch that got new commits from
// elsewhere (a pull in the folder, another session) has another lockfile, and a dev server then fails on imports.
const LOCKFILES = ['pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'yarn.lock', 'package-lock.json', 'npm-shrinkwrap.json'];
const installFile = (wt) => path.join(tryGit(['rev-parse', '--absolute-git-dir'], wt), 'zero-friction-install.json');
export function lockHash(wt) {
  const h = crypto.createHash('sha256'); let any = false;
  for (const f of LOCKFILES) { try { h.update(`${f}\0`).update(fs.readFileSync(path.join(wt, f))); any = true; } catch {} }
  return any ? h.digest('hex') : '';
}
// True when the folder has a lockfile and it is not the one recorded at the last install. With no record (a folder
// from before the record, or installed by hand), one with node_modules has its install taken as current and recorded
// now, so the first run after an upgrade does not install again and restart in every folder; one without is owed.
export function lockChanged(wt) {
  const now = lockHash(wt);
  if (!now) return false;
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(installFile(wt), 'utf8')); } catch {}
  if (rec) return rec.lockHash !== now;
  if (!fs.existsSync(path.join(wt, 'node_modules'))) return true;
  try { recordInstall(wt); } catch {}
  return false;
}
export const recordInstall = (wt) => fs.writeFileSync(installFile(wt), `${JSON.stringify({ lockHash: lockHash(wt), at: new Date().toISOString() })}\n`);

const PM_RUN = (wt) => (fs.existsSync(path.join(wt, 'pnpm-lock.yaml')) ? 'pnpm run storybook' : fs.existsSync(path.join(wt, 'yarn.lock')) ? 'yarn storybook' : 'npm run storybook --');

// The config to serve with: the project's, or, when it names no screen, its package.json Storybook script on this slot's port.
export function withScreens(config, wt) {
  if (config.ui?.playgrounds?.length || config.ui?.storybookStart) return config;
  let script = '';
  try { script = JSON.parse(fs.readFileSync(path.join(wt, 'package.json'), 'utf8')).scripts?.storybook || ''; } catch {}
  // Another runner around it (nx, turbo) takes other flags: that command is the project's to write in ui.storybookStart.
  if (!/(^|\s)(storybook dev|start-storybook)(\s[^&|;]*)?$/.test(script)) return config;
  return { ...config, ui: { ...config.ui, storybookStart: `${PM_RUN(wt)} -p {port} --ci`, storybookUrl: 'http://localhost:{port}' } };
}

// The one screen to open when none is named: the first playground that can start, else Storybook.
export const screenOf = (units) => [...units.values()].filter((u) => u.kind !== 'service' && u.start).map((u) => u.name)[0] || '';

export async function openPr(text, { cwd = process.cwd(), skip = [], names = [], runCode = false, restarts = false, timeoutMs = DEFAULT_TIMEOUT_S * 1000, tool = runTool, editor = openEditor, say = () => {} } = {}) {
  const here = gitRoot(cwd);
  if (!here) throw new NotFound(`Not a git repository: ${cwd}`);
  const root = mainCheckoutRoot(here);
  const remote = tryGit(['remote', 'get-url', 'origin'], root) || '';
  const steps = []; const step = (name, state, note = '', extra = {}) => { steps.push({ name, state, note, ...extra }); say(`${name}: ${state}${note ? ` (${note})` : ''}`); return state; };

  const ref = parseRef(text);
  if (ref?.repo && ref.repo !== repoOfRemote(remote)) throw new NotFound(`That pull request is of ${ref.repo}, and this checkout is ${repoOfRemote(remote) || 'without a remote'}: run it in a checkout of ${ref.repo}.`);
  const pr = ref ? readPr(ref.number, { root, remote, tool }) : null;
  const local = ref ? '' : String(text).trim().replace(/^origin\//, '');
  const { branch, start } = fetchBranch(root, { ...(pr || { branch: local }), github: !/bitbucket\.org/i.test(remote) });

  const had = listWorktreeEntries(root).find((e) => e.branch === branch && fs.existsSync(e.path));
  const mainConfig = loadConfig(root).config;
  gitNet(['fetch', '--quiet', '--no-tags', 'origin'], root);
  const own = isOwn(root, pr, [start, tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], root)].filter(Boolean), mainConfig);
  const mayRun = own || runCode;

  let folder = had?.path; let fresh = false; let moved = false;
  if (!folder) {
    folder = createWorktree(branch.replace(/[^\w.-]+/g, '-'), root, { base: start.replace(/^origin\//, ''), branch, own, install: false });
    const on = tryGit(['symbolic-ref', '--short', 'HEAD'], folder);
    if (on !== branch) throw new NotFound(`${folder} already exists on ${on || 'no branch'}: move or remove it (wt.mjs remove), then run this again.`);
    fresh = true;
  }
  const u = update(folder, start, own); moved = u.moved;
  step('checkout', u.behind ? 'behind' : 'ok', [fresh ? 'new worktree' : 'the checkout that already had the branch', u.note].filter(Boolean).join('; '));
  const result = { pr: pr && { number: pr.number, url: pr.url, title: pr.title, state: pr.state }, branch, folder, own, steps, url: '' };

  const config = withScreens(loadConfig(folder).configured ? loadConfig(folder).config : mainConfig, folder);
  if (!skip.includes('editor')) {
    const e = await editor(folder, mainConfig, { waitMs: 20000 });
    step('editor', !e.started ? 'failed' : e.connected === false ? 'not connected' : 'ok', e.error || (e.connected === false ? 'no connection to WSL showed yet: the window may be a network folder' : e.command));
  }

  const { slot, ports } = currentPorts(folder);
  const units = unitsOf(config, ports);
  const wanted = names.length ? names : [screenOf(units)].filter(Boolean);
  const install = installCommandFor(folder, config.worktree?.install || 'auto');
  const needsInstall = !skip.includes('install') && install && (fresh || moved || fs.existsSync(owedFile(folder)) || (fs.existsSync(path.join(folder, 'package.json')) && !fs.existsSync(path.join(folder, 'node_modules'))) || lockChanged(folder));
  if (needsInstall) fs.writeFileSync(owedFile(folder), '');
  const serves = !skip.includes('serve');
  if (!mayRun && (needsInstall || (serves && wanted.length))) {
    step('run', 'waiting', `not run yet, since this is someone else's code: ${[needsInstall && install, ...(serves ? waves(units, wanted).flat().map((x) => x.start && `${x.start} (${x.name})`) : [])].filter(Boolean).join('; then ')}`);
    return { ...result, code: 4 };
  }
  let installed = true;
  if (needsInstall) {
    say(`install: ${install}`);
    const r = sh(install, folder, 900000);
    installed = r.ok;
    if (r.ok) { fs.rmSync(owedFile(folder), { force: true }); recordInstall(folder); }
    step('install', r.ok ? 'ok' : 'failed', r.ok ? install : `${install}: ${r.output.trim().split('\n').slice(-8).join('\n')}`);
  }
  if (serves && !wanted.length) step('serve', 'nothing', 'no playground or Storybook is configured (ui.playgrounds, ui.storybookStart) and package.json has no script that runs storybook dev');
  else if (serves && !installed) step('serve', 'skipped', 'the install failed');
  else if (serves) {
    const again = restarts || (needsInstall && installed);
    const r = await (again ? restart : serve)({ root: folder, config, slot, ports, names: wanted, timeoutMs });
    for (const x of r.results) {
      // On a fixed port in a second checkout, what answers may be another branch's server: never shown as this one.
      const other = x.state === 'reused' && slot !== 0 && !units.get(x.name)?.ownPort;
      step('serve', other ? 'failed' : ['started', 'running', 'reused'].includes(x.state) ? 'ok' : x.state, other ? `${x.name}: port ${x.port} already answers and its start never takes {port}, so that may be another branch's server` : `${x.name} ${x.state}${x.url ? ` at ${x.url}` : ''}${x.note ? `; ${x.note}` : ''}${x.tail ? `\n${x.tail}` : ''}`);
      if (x.name === wanted[0] && steps.at(-1).state === 'ok') result.url = x.url;
    }
    if (result.url && !skip.includes('page')) {
      const p = tool(process.execPath, [path.join(SCRIPTS, 'ui', 'open-page.mjs'), result.url], root);
      step('page', p.ok ? 'ok' : 'failed', p.ok ? p.out : p.err);
    }
  }
  const bad = steps.some((s) => ['failed', 'skipped', 'behind', 'not connected'].includes(s.state));
  return { ...result, code: bad ? 1 : steps.some((s) => ['starting', 'waiting'].includes(s.state)) ? 3 : 0 };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['run-code', 'restart', 'json']);
  const skip = list(flags.skip); const timeoutMs = Number(flags.timeout || DEFAULT_TIMEOUT_S) * 1000;
  if (_.length !== 1 || skip.some((s) => !STEPS.includes(s)) || !(timeoutMs > 0)) { console.error(`Usage: open-pr.mjs <number | url | branch> [--serve <name,...>] [--skip ${STEPS.join(',')}] [--run-code] [--restart] [--timeout <s>] [--json]`); process.exit(2); }
  try {
    const r = await openPr(_[0], { skip, names: list(flags.serve), runCode: !!flags['run-code'], restarts: !!flags.restart, timeoutMs, say: (l) => process.stderr.write(`${l}\n`) });
    if (flags.json) console.log(JSON.stringify(r, null, 2));
    else {
      console.log(`${r.pr ? `#${r.pr.number} ${r.pr.title} (${r.pr.state}) ${r.pr.url}\n` : ''}branch ${r.branch}\nfolder ${r.folder}${r.url ? `\npage   ${r.url}` : ''}`);
      if (r.code === 4) console.log('Nothing of the project ran: show the person what would run, and run this again with --run-code after their yes.');
    }
    process.exitCode = r.code;
  } catch (e) { console.error(e.message); process.exitCode = e instanceof NotFound ? 2 : 1; }
}
