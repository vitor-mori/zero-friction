// Slots and ports: each worktree gets a slot number in .zf-slot and one port per service from it.
import fs from 'node:fs';
import path from 'node:path';
import { gitCommonDir, excludeLocally, mkdirLock } from '../run.mjs';
import { linkedWorktrees, worktreesDir, samePath } from '../worktree-paths.mjs';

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

// Ports for a worktree slot: one per service, in a block of `per` ports from `base`, or in the service's own range,
// each moved by `shift` (worktree.portShift).
export function portsFor(slot, base = 6100, per = 10, services = DEFAULT_SERVICES, shift = 0) {
  const start = base + slot * per + shift;
  const named = Object.fromEntries(Object.entries(services).map(([k, v]) => [k, typeof v === 'number' ? start + v : v.base + slot * (v.step || 1) + shift]));
  return { ...named, range: [start, start + per - 1] };
}
// worktree.portShift: added to every port this machine computes. WSL distros share one network (one VM), so two
// distros running the same project, or projects with the same ports, take each other's ports unless each distro's
// user file sets its own shift (0, 100, 200).
export const portShiftOf = (config = {}) => (Number.isInteger(config.worktree?.portShift) ? config.worktree.portShift : 0);
export const portsOf = (slot, config = {}) => portsFor(slot, config.worktree?.portBase, config.worktree?.portsPerSlot, servicesOf(config), portShiftOf(config));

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
// did not create (made before it, or by hand): it gets ports but session start never removes it. The pick and the
// write happen under a lock in git's common folder, so worktrees created at the same time (a workflow starting
// several implementers) never get the same slot and ports; without the lock after 10 seconds it goes on anyway.
export function writeSlot(root, wt, config, { adopted = false, external = '', note = '' } = {}) {
  const common = gitCommonDir(root);
  const release = common ? mkdirLock(path.join(common, 'zero-friction-slots'), { waitMs: 10000, staleMs: 30000 }) : null;
  try {
    const slot = nextSlot(worktreesDir(root, config), linkedWorktrees(root).filter((p) => !samePath(p, wt)));
    const ports = portsOf(slot, config);
    fs.writeFileSync(path.join(wt, '.zf-slot'), JSON.stringify({ slot, ports, ...(adopted ? { adopted: true } : {}), ...(external ? { external } : {}), ...(note ? { note } : {}) }, null, 2) + '\n');
    excludeLocally(root, '.zf-slot');
    return { slot, ports };
  } finally { if (release) release(); }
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

// What the plugin knows of a worktree from its .zf-slot: { slot, ports, adopted, external } or null.
export function readSlot(wt) {
  try { return JSON.parse(fs.readFileSync(path.join(wt, '.zf-slot'), 'utf8')); } catch { return null; }
}
