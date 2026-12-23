// Removing the worktrees that worktree-create.mjs made. Used by the WorktreeRemove hook and, because Claude Code
// does not always call that hook (for example in non-interactive runs), by session start for leftovers.
import fs from 'node:fs';
import path from 'node:path';
import { tryGit } from './run.mjs';
import { pullBlocksFromWorktrees } from './delivery.mjs';
import { linkedWorktrees, worktreesDir, worktreeDirs, isInside, mainCheckoutRoot } from './worktree-paths.mjs';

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

// Removes a worktree with no uncommitted changes; deletes its branch only when that has no unmerged commits.
export function removeWorktree(wt) {
  const status = tryGit(['status', '--porcelain'], wt);
  if (status === null) return { removed: false, reason: `${wt} is not a git worktree; left as is.` };
  if (status) return { removed: false, reason: `kept ${wt}: it has uncommitted changes. Commit or discard them, then run git worktree remove.` };
  const branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], wt);
  const common = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], wt);
  const main = common ? path.dirname(path.resolve(common)) : path.resolve(wt, '..', '..', '..');
  // Block files are gitignored, so git status calls the worktree clean while a finished or
  // needs-decision block report sits in it. Copy them to the main checkout before removing.
  const deliveries = path.join(wt, '.zero-friction', 'deliveries');
  if (fs.existsSync(deliveries)) for (const id of fs.readdirSync(deliveries)) {
    try { pullBlocksFromWorktrees(main, path.join(main, '.zero-friction', 'deliveries', id)); } catch {}
  }
  if (tryGit(['worktree', 'remove', '--force', wt], main) === null) return { removed: false, reason: `git worktree remove failed for ${wt}.` };
  const branchKept = branch && branch !== 'HEAD' && tryGit(['branch', '-d', branch], main) === null;
  return { removed: true, branch, ...(branchKept ? { reason: `kept branch ${branch}: it has commits that are not merged yet.` } : {}) };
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
