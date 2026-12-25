// Removing the worktrees that worktree-create.mjs made. Used by the WorktreeRemove hook and, because Claude Code
// does not always call that hook (for example in non-interactive runs), by session start for leftovers.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { tryGit, git as execGit } from './run.mjs';
import { dropInstalls, alignInstalls, dropStaleInstalls, dropMisspelledInstalls } from './plugin-scope.mjs';
import { pullBlocksFromWorktrees } from './delivery.mjs';
import { linkedWorktrees, worktreesDir, worktreeDirs, isInside, mainCheckoutRoot, allCheckouts, samePath } from './worktree-paths.mjs';

export { linkedWorktrees };

// The services that get a port in each slot (worktree.ports). A number is the service's offset inside the slot's
// block of portsPerSlot ports from portBase ({ "storybook": 0, "app": 1 }); { "base": 4200, "step": 1 } gives the
// service its own range, base + slot × step, for projects where each kind of server has its own port family
// (playgrounds from 4200, Storybook from 9000, the back end from 8080). Without it: Storybook, app and e2e.
export const DEFAULT_SERVICES = { storybook: 0, app: 1, e2e: 2 };
const validService = (v) => (Number.isInteger(v) && v >= 0) || (v && typeof v === 'object' && Number.isInteger(v.base) && v.base > 0 && (v.step === undefined || (Number.isInteger(v.step) && v.step > 0)));
export function servicesOf(config = {}) {
  const own = config.worktree?.ports;
  if (!own || typeof own !== 'object' || Array.isArray(own)) return DEFAULT_SERVICES;
  const ok = Object.entries(own).filter(([k, v]) => k && validService(v));
  return ok.length ? Object.fromEntries(ok) : DEFAULT_SERVICES;
}

// Ports for a worktree slot: one per service, in a block of `per` ports from `base`, or in the service's own range.
export function portsFor(slot, base = 6100, per = 10, services = DEFAULT_SERVICES) {
  const start = base + slot * per;
  const named = Object.fromEntries(Object.entries(services).map(([k, v]) => [k, typeof v === 'number' ? start + v : v.base + slot * (v.step || 1)]));
  return { ...named, range: [start, start + per - 1] };
}
export const portsOf = (slot, config = {}) => portsFor(slot, config.worktree?.portBase, config.worktree?.portsPerSlot, servicesOf(config));

// The ports a test run starts its own servers on, apart from the servers left running for the person (a playground
// they are trying, an API with keys they typed): each service's port plus worktree.testPortOffset (default 1000).
// An end-to-end run that took the person's ports failed three times, and restarting their API lost what they typed.
export function testPortsOf(slot, config = {}) {
  const off = Number.isInteger(config.worktree?.testPortOffset) ? config.worktree.testPortOffset : 1000;
  const ports = portsOf(slot, config);
  return Object.fromEntries(Object.entries(ports).filter(([k, v]) => k !== 'range' && Number.isInteger(v)).map(([k, v]) => [k, v + off]));
}

// Fills {port:<service>} and {port} (the given default service) in a URL or command with this slot's ports.
// Throws on a service the slot does not have, so a typo never opens another worktree's server.
export function fillPorts(text, ports, defaultService = 'app') {
  return String(text || '').replace(/\{port(?::([\w-]+))?\}/g, (_, name) => {
    const key = name || defaultService;
    if (!Number.isInteger(ports[key])) throw new Error(`no port named "${key}" in worktree.ports (${Object.keys(ports).filter((k) => k !== 'range').join(', ')})`);
    return String(ports[key]);
  });
}

// A playground's URL by name, with this slot's ports: {port} there means the service named like the playground
// (or its own "port" field), else "app".
export function playgroundUrl(config, name, ports) {
  const p = (config.ui?.playgrounds || []).find((x) => x.name === name);
  if (!p) throw new Error(`no playground named "${name}" in ui.playgrounds`);
  const service = p.port || (Number.isInteger(ports[p.name]) ? p.name : 'app');
  return fillPorts(p.url, ports, service);
}

// The lowest free slot among the worktrees in the worktree folder and any other ones git lists.
export function nextSlot(worktreesDir, others = []) {
  const used = new Set();
  const dirs = fs.existsSync(worktreesDir) ? fs.readdirSync(worktreesDir).map((d) => path.join(worktreesDir, d)) : [];
  for (const d of [...dirs, ...others]) {
    try { used.add(JSON.parse(fs.readFileSync(path.join(d, '.zf-slot'), 'utf8')).slot); } catch {}
  }
  let s = 1;
  while (used.has(s)) s++;
  return s;
}

// Gives a worktree a slot and its ports in .zf-slot, kept out of git status. `adopted` marks a worktree the plugin
// did not create (made before it, or by hand): it gets ports but session start never removes it.
export function writeSlot(root, wt, config, { adopted = false, external = '', note = '' } = {}) {
  const slot = nextSlot(worktreesDir(root, config), linkedWorktrees(root).filter((p) => p !== path.resolve(wt)));
  const ports = portsOf(slot, config);
  fs.writeFileSync(path.join(wt, '.zf-slot'), JSON.stringify({ slot, ports, ...(adopted ? { adopted: true } : {}), ...(external ? { external } : {}), ...(note ? { note } : {}) }, null, 2) + '\n');
  const common = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], root);
  if (common) {
    const exclude = path.join(common, 'info', 'exclude');
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    const cur = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
    if (!cur.split('\n').includes('.zf-slot')) fs.appendFileSync(exclude, `${cur && !cur.endsWith('\n') ? '\n' : ''}.zf-slot\n`);
  }
  return { slot, ports };
}

// Worktrees without .zf-slot (created before the plugin, or by hand) would use the main checkout's ports; this
// reserves a slot for each. Returns [{ path, slot }].
export function adoptWorktrees(root, config) {
  const done = [];
  for (const wt of linkedWorktrees(root)) {
    if (fs.existsSync(path.join(wt, '.zf-slot'))) continue;
    const { slot } = writeSlot(root, wt, config, { adopted: true });
    done.push({ path: wt, slot });
  }
  return done;
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Whether `pid` is codegraph's daemon for `wt`: its own registry (~/.codegraph/daemons) says so, or the process is a
// codegraph one. A pid file left from a crash can name a pid the system gave to another program since.
export function isCodegraphDaemon(pid, wt, { home = os.homedir(), platform = process.platform } = {}) {
  const reg = path.join(home, '.codegraph', 'daemons');
  try {
    for (const f of fs.readdirSync(reg)) {
      try { const r = JSON.parse(fs.readFileSync(path.join(reg, f), 'utf8')); if (Number(r.pid) === pid && r.root && path.resolve(r.root).toLowerCase() === path.resolve(wt).toLowerCase()) return true; } catch {}
    }
  } catch {}
  if (platform === 'linux') { try { return /codegraph/.test(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8')); } catch { return false; } }
  if (platform === 'win32') return /codegraph/i.test(spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).stdout || '');
  return /codegraph/.test(spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).stdout || '');
}

// Stops the codegraph daemon a session started in the worktree (codegraph serve --mcp keeps its index open, and on
// Windows git cannot delete the folder while it runs). The daemon's pid is in .codegraph/daemon.pid; it shuts down on
// SIGTERM. Returns 'stopped', 'none', or a reason it was left alone.
export function stopCodegraph(wt, { wait = 5000, home = os.homedir(), platform = process.platform } = {}) {
  const f = path.join(wt, '.codegraph', 'daemon.pid');
  if (!fs.existsSync(f)) return 'none';
  const raw = fs.readFileSync(f, 'utf8');
  let pid = null;
  try { pid = Number(JSON.parse(raw).pid); } catch { pid = Number((raw.match(/\d+/) || [])[0]); }
  if (!pid || pid === process.pid || !alive(pid)) return 'none';
  if (!isCodegraphDaemon(pid, wt, { home, platform })) return `pid ${pid} in .codegraph/daemon.pid is not codegraph's; left alone`;
  try { process.kill(pid, 'SIGTERM'); } catch { return 'none'; }
  const end = Date.now() + wait;
  while (alive(pid) && Date.now() < end) sleep(100);
  if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch {} sleep(300); }
  return alive(pid) ? `codegraph daemon ${pid} did not stop` : 'stopped';
}

// Removes a worktree with no uncommitted changes; deletes its branch only when it has no unmerged commits. Stops the
// worktree's codegraph daemon first and drops the plugin install records of the folder after.
export function removeWorktree(wt) {
  const status = tryGit(['status', '--porcelain'], wt);
  if (status === null) return { removed: false, reason: `${wt} is not a git worktree; left as is.` };
  if (status) return { removed: false, reason: `kept ${wt}: it has uncommitted changes. Commit or discard them, then run git worktree remove.` };
  const branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], wt);
  const common = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], wt);
  const main = common ? path.dirname(path.resolve(common)) : path.resolve(wt, '..', '..', '..');
  // Plans live in the checkout the work happens in and are gitignored unless deliveriesInGit is on, so a worktree
  // that holds an open plan (plan.md) git does not track keeps it: removing the folder would delete the plan with it.
  const deliveries = path.join(wt, '.zero-friction', 'deliveries');
  const ids = fs.existsSync(deliveries) ? fs.readdirSync(deliveries) : [];
  const plans = ids.filter((id) => fs.existsSync(path.join(deliveries, id, 'plan.md')) && !tryGit(['ls-files', '--', `.zero-friction/deliveries/${id}/plan.md`], wt));
  if (plans.length) return { removed: false, reason: `kept ${wt}: it holds the open delivery plan(s) ${plans.join(', ')}. Close them (close-plan.mjs), or move each folder to the checkout that continues the work, then remove the worktree.` };
  // Block files are gitignored, so git status calls the worktree clean while a finished or needs-decision block
  // report sits in it. Copy them to the checkout that holds their plan before removing.
  for (const id of ids) {
    const home = allCheckouts(main).find((top) => !samePath(top, wt) && fs.existsSync(path.join(top, '.zero-friction', 'deliveries', id, 'plan.md')));
    try { pullBlocksFromWorktrees(main, path.join(home || main, '.zero-friction', 'deliveries', id)); } catch {}
  }
  const daemon = stopCodegraph(wt);
  let gone = tryGit(['worktree', 'remove', '--force', wt], main) !== null;
  // A file another process just let go of (Windows) can need a moment.
  if (!gone) { sleep(1000); gone = tryGit(['worktree', 'remove', '--force', wt], main) !== null; }
  if (!gone) {
    let msg = '';
    try { execGit(['worktree', 'remove', '--force', wt], main); } catch (e) { msg = String(e.stderr || e.message || '').trim().split('\n').pop(); }
    return { removed: false, reason: `git worktree remove failed for ${wt}${msg ? `: ${msg}` : ''}${daemon !== 'none' && daemon !== 'stopped' ? ` (${daemon})` : ''}. A program with a file open in it (an editor, a dev server, a terminal) keeps it; close it and run wt.mjs remove again.` };
  }
  const plugins = dropInstalls(wt);
  const branchKept = branch && branch !== 'HEAD' && !dropBranch(main, branch);
  return { removed: true, branch, plugins, ...(daemon === 'stopped' ? { codegraph: 'stopped' } : {}), ...(branchKept ? { reason: `kept branch ${branch}: it has commits that no other branch or remote has. Push or merge them, or delete it with git branch -D ${branch}.` } : {}) };
}

// Deletes a removed worktree's branch when every commit on it is also on another branch or a remote: a branch that
// started from DEV-1006 or origin/release and got no commits of its own goes, whatever master holds. git branch -d
// alone only looks at the main checkout's HEAD, so it kept those. --exclude is read under refs/heads/ by --branches.
// Returns true when the branch is gone.
export function dropBranch(root, branch) {
  const own = tryGit(['rev-list', '-n', '1', `refs/heads/${branch}`, '--not', `--exclude=${branch}`, '--branches', '--remotes'], root);
  if (own === null || own !== '') return false;
  return tryGit(['branch', '-D', branch], root) !== null;
}

// The worktree that has `branch` checked out, wherever it is, or null.
export function worktreeOfBranch(root, branch) {
  const blocks = (tryGit(['worktree', 'list', '--porcelain'], root) || '').split('\n\n');
  const b = blocks.find((x) => x.split('\n').includes(`branch refs/heads/${branch}`));
  return b ? path.resolve(b.split('\n')[0].replace(/^worktree /, '')) : null;
}

// What the plugin knows of a worktree from its .zf-slot: { slot, ports, adopted, external } or null.
export function readSlot(wt) {
  try { return JSON.parse(fs.readFileSync(path.join(wt, '.zf-slot'), 'utf8')); } catch { return null; }
}

// Clean worktrees the plugin made (they hold .zf-slot, not marked adopted or external) in the worktree folder or
// the old default, untouched for minAgeHours. Worktrees anywhere else, or another tool's, are never swept.
export function sweepWorktrees(root, now = Date.now(), minAgeHours = 6, config = {}) {
  const main = mainCheckoutRoot(root);
  const dirs = worktreeDirs(main, config);
  const removed = [];
  for (const wt of linkedWorktrees(main)) {
    if (!dirs.some((d) => isInside(wt, d))) continue;
    const slot = path.join(wt, '.zf-slot');
    const own = readSlot(wt);
    if (!own || own.adopted || own.external) continue;
    const touched = Math.max(fs.statSync(slot).mtimeMs, fs.statSync(wt).mtimeMs);
    if (now - touched < minAgeHours * 3600e3) continue;
    const r = removeWorktree(wt);
    if (r.removed) removed.push(path.basename(wt));
  }
  return removed;
}

// Keeps the per-folder plugin installs of the repository's worktrees in step with the main checkout's: each
// worktree's record gets the main checkout's version (an update made there, or one the CLI skipped in the worktree),
// and records of worktrees that are gone, or spelled in another letter case than the disk, are dropped. Settings files
// are never touched. Edits only Claude Code's install record; sessions open in a
// worktree load the new version when they restart. Returns { aligned: [...], dropped: [...] }.
export function syncWorktreePlugins(root, config = {}, opts = {}) {
  if (config.worktree?.plugins === false) return { aligned: [], dropped: [] };
  const main = mainCheckoutRoot(root);
  const wts = linkedWorktrees(main);
  const misspelled = dropMisspelledInstalls([main, ...wts], opts);
  return { aligned: alignInstalls(main, wts, opts), dropped: [...misspelled, ...dropStaleInstalls(worktreeDirs(main, config), opts)] };
}
