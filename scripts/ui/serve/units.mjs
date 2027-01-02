// What serve.mjs can start: each playground, Storybook and each companion service (ui.services), with this slot's
// ports filled into its start, URL and environment, and the order their `needs` ask for.
import { fillPorts } from '../../lib/worktrees.mjs';

// The port a URL names, or its scheme's default (`explicit`: only a port written in it); null for no URL.
function urlPort(url, { explicit = false } = {}) {
  try { const u = new URL(url); return Number(u.port) || (explicit ? null : u.protocol === 'https:' ? 443 : 80); } catch { return null; }
}

// One unit, with every {port} / {port:<service>} filled. A placeholder that names no service of this slot leaves the
// unit with an `error` instead of a port of another worktree.
function unit({ kind, name, start = '', service, named = false, url = '', env = {}, needs = [], ready = '' }, ports) {
  const u = { kind, name, service, start: '', url: '', env: {}, needs: Array.isArray(needs) ? needs : [], port: null, health: '', readyText: '' };
  try {
    if (named && !Number.isInteger(ports[service])) throw new Error(`no port named "${service}" in worktree.ports (${Object.keys(ports).filter((k) => k !== 'range').join(', ')})`);
    u.start = fillPorts(start, ports, service);
    u.url = url ? fillPorts(url, ports, service) : '';
    u.env = Object.fromEntries(Object.entries(env || {}).map(([k, v]) => [k, fillPorts(v, ports, service)]));
    // A start that never names the slot's port listens on its own default port, which is another worktree's in a slot
    // other than 0: said in the output, so the person is not sent to a server of another branch.
    u.ownPort = /\{port(:[\w-]+)?\}/.test(`${start} ${Object.values(env || {}).join(' ')}`);
    // Such a server is looked for where its URL says it listens, not on the slot's port it never gets (a Storybook on
    // 6017 reported down while the slot's port was 6211).
    const written = urlPort(u.url, { explicit: true });
    u.slotPort = Number.isInteger(ports[service]) ? ports[service] : null;
    u.port = !u.ownPort && written ? written : Number.isInteger(ports[service]) ? ports[service] : urlPort(u.url);
    const r = ready ? fillPorts(ready, ports, service) : '';
    if (/^https?:\/\//i.test(r)) u.health = r;
    else if (r.startsWith('/')) u.health = `${u.url ? new URL(u.url).origin : `http://localhost:${u.port}`}${r}`;
    else if (r) u.readyText = r;
    if (!u.health && !u.readyText) u.health = u.url;
  } catch (e) { u.error = e.message; }
  if (!u.port && !u.health && !u.readyText && !u.error) u.error = `no port: set ${kind === 'service' ? 'port' : 'url'} or a worktree.ports service named ${name}`;
  return u;
}

// Every unit the config describes, by name. A name used twice keeps its first entry.
export function unitsOf(config = {}, ports = {}) {
  const ui = config.ui || {};
  const units = new Map();
  const add = (spec) => { if (spec.name && !units.has(spec.name)) units.set(spec.name, unit(spec, ports)); };
  for (const p of ui.playgrounds || []) {
    add({ kind: 'playground', name: p.name, start: p.start, service: p.port || (Number.isInteger(ports[p.name]) ? p.name : 'app'), named: !!p.port, url: p.url, env: p.env, needs: p.needs, ready: p.ready });
  }
  if (ui.storybookUrl || ui.storybookStart) add({ kind: 'storybook', name: 'storybook', start: ui.storybookStart, service: 'storybook', url: ui.storybookUrl || 'http://localhost:{port}' });
  for (const s of ui.services || []) add({ kind: 'service', name: s.name, start: s.start, service: s.port || s.name, named: !!s.port, url: s.url, env: s.env, needs: s.needs, ready: s.ready });
  return units;
}

// What serve.mjs starts with no names: every playground and Storybook (services come in through needs).
export const defaultNames = (units) => [...units.values()].filter((u) => u.kind !== 'service').map((u) => u.name);

// The named units and everything they need, in waves: each wave needs only the waves before it. Throws on a name the
// config does not have and on needs that loop.
export function waves(units, names) {
  const order = [];
  const state = new Map();
  const visit = (name, from) => {
    const u = units.get(name);
    if (!u) throw new Error(`no playground, service or storybook named "${name}"${from ? ` (needed by ${from})` : ''}; known: ${[...units.keys()].join(', ') || 'none'}`);
    if (state.get(name) === 'done') return;
    if (state.get(name) === 'visiting') throw new Error(`needs loop through "${name}"`);
    state.set(name, 'visiting');
    for (const n of u.needs) visit(n, name);
    state.set(name, 'done');
    order.push(u);
  };
  for (const n of names) visit(n);
  const level = new Map();
  for (const u of order) level.set(u.name, u.needs.length ? Math.max(...u.needs.map((n) => level.get(n))) + 1 : 0);
  const out = [];
  for (const u of order) (out[level.get(u.name)] ||= []).push(u);
  return out;
}
