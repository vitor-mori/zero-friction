// Removing the worktrees that worktree-create.mjs made. Used by the WorktreeRemove hook and, because Claude Code
// does not always call that hook (for example in non-interactive runs), by session start for leftovers.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { tryGit, git as execGit } from './run.mjs';
import { dropInstalls, alignInstalls, dropStaleInstalls, dropMisspelledInstalls } from './plugin-scope.mjs';
import { pullBlocksFromWorktrees } from './delivery.mjs';
import { linkedWorktrees, worktreesDir, worktreeDirs, isInside, mainCheckoutRoot, allCheckouts, samePath, linkedWorktreeOf } from './worktree-paths.mjs';
import { resolveStart, integrationBase } from './branch-start.mjs';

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
// worktree's codegraph daemon first and drops the plugin install records of the folder after. `discard` (the person
// said to throw the changes away) removes it with its uncommitted, staged and untracked files, and says which.
export function removeWorktree(wt, { discard = false } = {}) {
  const status = tryGit(['status', '--porcelain'], wt);
  if (status === null) return { removed: false, reason: `${wt} is not a git worktree; left as is.` };
  const loose = status ? status.split('\n').filter(Boolean).map(porcelainPath) : [];
  if (loose.length && !discard) return { removed: false, reason: `kept ${wt}: it has uncommitted, staged or untracked files (${loose.slice(0, 5).join(', ')}${loose.length > 5 ? ', …' : ''}). Commit them; only when the person said to throw them away, wt.mjs remove ${path.basename(wt)} --discard (--force does not do that: it only takes another tool's worktree).` };
  const branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], wt);
  const common = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], wt);
  const main = common ? path.dirname(path.resolve(common)) : path.resolve(wt, '..', '..', '..');
  // Plans live in the checkout the work happens in and are gitignored unless deliveriesInGit is on, so a worktree
  // that holds an open plan (plan.md) git does not track keeps it: removing the folder would delete the plan with it.
  const { ids, plans } = openPlans(wt);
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
  // git leaves the folder when it cannot delete links in it (Windows junctions for node_modules, linked files): a
  // folder that holds only links and empty folders goes too; one with a real file stays and is named.
  const leftover = fs.existsSync(wt) ? removeLinkOnly(wt) : null;
  const plugins = dropInstalls(wt);
  const branchKept = branch && branch !== 'HEAD' && !dropBranch(main, branch);
  return { removed: true, branch, plugins, ...(loose.length ? { discarded: loose } : {}), ...(leftover && leftover !== 'removed' ? { leftover } : {}), ...(daemon === 'stopped' ? { codegraph: 'stopped' } : {}), ...(branchKept ? { reason: `kept branch ${branch}: it has commits that no other branch or remote has. Push or merge them, or delete it with git branch -D ${branch}.` } : {}) };
}

// The path of a `git status --porcelain` line, also the first one, which git()'s trim took the leading space off.
export const porcelainPath = (l) => l.replace(/^[ MADRCUT?!]{1,2}\s+/, '');

// The delivery folders a worktree holds, and the open plans among them that git does not track (they would go with
// the folder).
function openPlans(wt) {
  const deliveries = path.join(wt, '.zero-friction', 'deliveries');
  const ids = fs.existsSync(deliveries) ? fs.readdirSync(deliveries) : [];
  return { ids, plans: ids.filter((id) => fs.existsSync(path.join(deliveries, id, 'plan.md')) && !tryGit(['ls-files', '--', `.zero-friction/deliveries/${id}/plan.md`], wt)) };
}

const refExists = (root, ref) => !!tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root);

// What is left of a worktree's work, so a finished one is removed and not left on the disk (a person found a dozen
// on their machine, integrated days before). { path, branch, base, kind, safe, landed, reasons, own, files }:
//   landed     the branch has commits of its own and every file they changed is the same in its base (the branch it
//              started from, else gitHost.baseBranch, local or on origin): integrated, squash-merged, folded into the
//              base's one commit. Compared by content, because integrate and squash merges leave other commits.
//   contained  every commit of its own is also on another local branch
//   pushed     every commit of its own is on a remote branch (the work is safe, but may still be under way)
//   empty      no commits of its own
//   open       commits found nowhere else
// `safe` (nothing would be lost by removing it and its local branch) needs a kind other than open, no uncommitted or
// untracked file, no open plan that git does not track and no lock.
export function worktreeWork(root, wt, config = {}, { locked = false } = {}) {
  const main = mainCheckoutRoot(root);
  const status = tryGit(['status', '--porcelain'], wt);
  if (status === null) return { path: wt, kind: 'open', safe: false, landed: false, reasons: ['not a git worktree'] };
  const reasons = [];
  if (status) reasons.push(`uncommitted or untracked files: ${status.split('\n').slice(0, 5).map(porcelainPath).join(', ')}${status.split('\n').length > 5 ? ', …' : ''}`);
  const { plans } = openPlans(wt);
  if (plans.length) reasons.push(`open delivery plan(s) ${plans.join(', ')}`);
  if (locked) reasons.push('locked (a running agent or background session)');
  const b = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], wt);
  const branch = b && b !== 'HEAD' ? b : null;
  const tip = branch ? `refs/heads/${branch}` : (tryGit(['rev-parse', 'HEAD'], wt) || 'HEAD');
  const baseBranch = config.gitHost?.baseBranch || 'main';
  const base = branch ? integrationBase(main, config, branch).ref : baseBranch;
  const start = (branch && resolveStart(main, branch, branch)?.commit) || [base, `origin/${base}`].filter((r) => refExists(main, r)).map((r) => tryGit(['merge-base', r, tip], main)).find(Boolean) || null;
  const own = start ? Number(tryGit(['rev-list', '--count', `${start}..${tip}`], main) || 0) : null;
  const files = start ? (tryGit(['diff', '--name-only', '--no-renames', start, tip], main) || '').split('\n').filter(Boolean) : [];
  const remoteName = (n) => `origin/${config.worktree?.remotePrefix || ''}${n.replace(new RegExp(`^${(config.worktree?.branchPrefix || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), '')}`;
  // Only the branch's own base: a change that undoes something the base added would match gitHost.baseBranch file
  // for file while it is in no branch. integrationBase already falls back to gitHost.baseBranch when the base is gone.
  const candidates = [...new Set([base, `origin/${base}`, remoteName(base)])].filter((r) => r !== branch && refExists(main, r));
  const landedIn = own && files.length ? candidates.find((r) => tryGit(['diff', '--name-only', '--no-renames', r, tip, '--', ...files], main) === '') : null;
  const excl = branch ? [`--exclude=${branch}`] : [];
  const elsewhere = tryGit(['rev-list', '-n', '1', tip, '--not', ...excl, '--branches', '--remotes'], main) === '';
  const onRemote = tryGit(['rev-list', '-n', '1', tip, '--not', '--remotes'], main) === '';
  const kind = landedIn ? 'landed' : own === 0 ? 'empty' : onRemote ? 'pushed' : elsewhere ? 'contained' : 'open';
  if (kind === 'open') reasons.push(own === null ? 'no start found to compare with' : `${own} commit(s) found on no other branch or remote, and ${files.length} changed file(s) not the same in ${base}`);
  return { path: wt, branch, base, landedIn: landedIn || null, kind, safe: !reasons.length, landed: kind === 'landed' && !reasons.length, reasons, own, files: files.length };
}

// Marks a worktree as finished in its .zf-slot: session start in any checkout of the repository removes it and its
// branch, for the worktree a session runs in (Windows does not delete the folder a running program is in).
// The mark records the branch and its tip, so a worktree picked up again (a new commit, another branch checked out)
// loses it; `integrated` ({ base, commit }) is integrate.mjs naming the base and the commit it made there.
export function markFinished(wt, { integrated = null } = {}) {
  const f = path.join(wt, '.zf-slot');
  let slot = {};
  try { slot = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
  const b = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], wt);
  const mark = { finished: new Date().toISOString(), branch: b && b !== 'HEAD' ? b : null, tip: tryGit(['rev-parse', 'HEAD'], wt) };
  const { integrated: _old, ...rest } = slot;
  fs.writeFileSync(f, JSON.stringify({ ...rest, ...mark, ...(integrated?.base && integrated?.commit ? { integrated } : {}) }, null, 2) + '\n');
}

// Whether integrate.mjs's word still holds: the commit it made is still in the base, local or on origin. A base
// reset or amended since then drops it, and the normal checks decide.
function integrationHolds(root, integrated) {
  if (!integrated?.base || !integrated?.commit || !refExists(root, integrated.commit)) return false;
  return [integrated.base, `origin/${integrated.base}`].some((r) => refExists(root, r) && tryGit(['merge-base', '--is-ancestor', integrated.commit, r], root) !== null);
}

// Removes a finished worktree and its local branch, after worktreeWork says nothing would be lost. `current` is the
// checkout the caller runs in: that one is only marked. `allow` lists the kinds that count as finished (a pushed or
// empty worktree only when the person or session names it). Returns { path, branch, kind, done: 'removed' | 'marked'
// | 'kept', reason, branchDeleted }. `integrated` ({ base, commit }) is integrate.mjs saying the work is in that base
// as that commit: the files are not compared, because the base may also have changed them, but only while the commit
// is still in the base; uncommitted files, plans and locks still keep it.
export function finishWorktree(root, wt, config = {}, { current = process.cwd(), allow = ['landed', 'contained', 'pushed', 'empty'], locked = false, dryRun = false, integrated = null } = {}) {
  let w = worktreeWork(root, wt, config, { locked });
  if (w.kind === 'open' && integrationHolds(mainCheckoutRoot(root), integrated)) {
    const reasons = w.reasons.filter((r) => !/found on no other branch or remote|no start found/.test(r));
    w = { ...w, kind: 'landed', base: integrated.base, landedIn: integrated.base, reasons, safe: !reasons.length, landed: !reasons.length };
  }
  const base = { path: wt, branch: w.branch, kind: w.kind, base: w.base };
  if (!w.safe) return { ...base, done: 'kept', reason: w.reasons.join('; ') };
  if (!allow.includes(w.kind)) return { ...base, done: 'kept', reason: w.kind === 'pushed' ? 'pushed but not in its base yet (name it to remove it anyway)' : `${w.kind}: name it to remove it` };
  const here = linkedWorktreeOf(path.resolve(current));
  if (here && samePath(here, wt)) {
    if (!dryRun) markFinished(wt, { integrated });
    return { ...base, done: dryRun ? 'would mark' : 'marked', reason: 'this session runs in it: a session start an hour or more later removes it and its branch' };
  }
  if (dryRun) return { ...base, done: 'would remove' };
  const r = removeWorktree(wt);
  if (!r.removed) return { ...base, done: 'kept', reason: r.reason };
  const main = mainCheckoutRoot(root);
  let branchDeleted = !w.branch || !tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${w.branch}`], main);
  if (!branchDeleted) branchDeleted = tryGit(['branch', '-D', w.branch], main) !== null;
  return { ...base, done: 'removed', branchDeleted, ...(branchDeleted ? {} : { reason: `branch ${w.branch} could not be deleted` }) };
}

// Removes a folder git left behind when it holds only links (symbolic links, Windows junctions) and empty folders. A
// link is removed itself, never followed. Returns 'removed', or the first real file found (the folder then stays).
export function removeLinkOnly(dir) {
  const walk = (d) => {
    for (const e of fs.readdirSync(d)) {
      const p = path.join(d, e);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) { const r = walk(p); if (r) return r; continue; }
      return p;
    }
    return null;
  };
  try {
    const real = walk(dir);
    if (real) return real;
    const drop = (d) => {
      for (const e of fs.readdirSync(d)) {
        const p = path.join(d, e);
        const st = fs.lstatSync(p);
        if (st.isSymbolicLink()) { try { fs.unlinkSync(p); } catch { fs.rmdirSync(p); } } else drop(p);
      }
      fs.rmdirSync(d);
    };
    drop(dir);
    return 'removed';
  } catch (e) { return `${dir} (${e.code || e.message})`; }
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

// The linked worktrees git lists as locked (Claude Code locks the worktree of a running agent or background session).
export function lockedWorktrees(root) {
  const blocks = (tryGit(['worktree', 'list', '--porcelain'], root) || '').split('\n\n');
  return new Set(blocks.filter((b) => b.split('\n').some((l) => l.startsWith('locked'))).map((b) => path.resolve(b.split('\n')[0].replace(/^worktree /, ''))));
}

const MARK_WAIT_MS = 3600e3;

// Session start: removes the worktrees marked finished (wt.mjs finish, integrate.mjs) an hour after the mark (the
// session that marked it may still be open in it, and git locks only agents' and background sessions'), wherever they are and
// whoever made them, after checking again that nothing would be lost, with their branch; and clean worktrees the
// plugin made (they hold .zf-slot, not marked adopted or external) in the worktree folder or the old default,
// untouched for minAgeHours, with their branch when its work landed in its base. Worktrees anywhere else, or another
// tool's, are never swept unless marked; the checkout the session runs in never is.
export function sweepWorktrees(root, now = Date.now(), minAgeHours = 6, config = {}, { current = null } = {}) {
  const main = mainCheckoutRoot(root);
  const dirs = worktreeDirs(main, config);
  const locked = lockedWorktrees(main);
  const here = current ? linkedWorktreeOf(path.resolve(current)) : null;
  const removed = [];
  for (const wt of linkedWorktrees(main)) {
    if (here && samePath(here, wt)) continue;
    const own = readSlot(wt);
    if (own?.finished) {
      // Picked up again after the mark (a new commit, another branch checked out): the mark goes, the worktree stays.
      const b = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], wt);
      if ((own.branch ?? null) !== (b && b !== 'HEAD' ? b : null) || (own.tip && own.tip !== tryGit(['rev-parse', 'HEAD'], wt))) {
        const { finished, branch, tip, integrated, ...rest } = own;
        fs.writeFileSync(path.join(wt, '.zf-slot'), JSON.stringify(rest, null, 2) + '\n');
        continue;
      }
      if (now - Date.parse(own.finished) < MARK_WAIT_MS) continue;
      const r = finishWorktree(main, wt, config, { current: main, locked: locked.has(wt), integrated: own.integrated || null });
      if (r.done === 'removed') removed.push(path.basename(wt));
      continue;
    }
    if (!dirs.some((d) => isInside(wt, d))) continue;
    if (!own || own.adopted || own.external || locked.has(wt)) continue;
    const touched = Math.max(fs.statSync(path.join(wt, '.zf-slot')).mtimeMs, fs.statSync(wt).mtimeMs);
    if (now - touched < minAgeHours * 3600e3) continue;
    const landed = worktreeWork(main, wt, config).landed;
    const r = landed ? finishWorktree(main, wt, config, { current: main, allow: ['landed'] }) : removeWorktree(wt);
    if (r.removed || r.done === 'removed') removed.push(path.basename(wt));
  }
  return removed;
}

// Worktrees whose work already landed in their base and that nothing keeps (safe to remove), still on the disk:
// named at session start and by the exit gate, so a session does not call the work done and leave them.
export function finishedWorktrees(root, config = {}) {
  const main = mainCheckoutRoot(root);
  const locked = lockedWorktrees(main);
  return linkedWorktrees(main).map((wt) => ({ ...worktreeWork(main, wt, config, { locked: locked.has(wt) }), marked: !!readSlot(wt)?.finished })).filter((w) => w.landed);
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
