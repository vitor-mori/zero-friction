#!/usr/bin/env node
// Starts the servers the person's review needs on this checkout's ports and leaves them running: the playgrounds,
// Storybook and the services they need first (an API with its profile). A session once handed the person the
// commands to start a playground and its API it had stopped for an e2e run, instead of starting them again.
//
//   serve.mjs [name...] [--timeout <s>] [--json]   start the named ones (default: every playground and Storybook)
//                                                   and what they need, wait until each answers; a server that
//                                                   already answers is used as it is, not restarted by this call
//   serve.mjs status [--json]                      which answer now, with the pid of the ones started here
//   serve.mjs stop <name...> | --all [--json]      stops only processes this script started (recorded pids)
//   serve.mjs restart <name...> | --all [--timeout <s>] [--json]
//                                                   stop (only its own process, as stop does), then start as above:
//                                                   new dependencies or config; one it did not start is left as it is
//
// Each process runs in the background in its own process group, its output in <git-common-dir>/zero-friction/serve/
// <slot>-<name>.log. --timeout is for the whole call (100 s by default, inside the Bash tool's 2 minutes): a server
// still starting then is left running, reported as `starting`, and the next call or `status` picks it up.
// Exit 0 when all answer, 1 when one did not come up (with the end of its log), 2 on a name or needs the config does
// not have, 3 when time ran out with some still starting (call again).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { currentPorts } from '../delivery/ports.mjs';
import { unitsOf, defaultNames, waves } from './serve/units.mjs';
import { portOpen, urlAnswers, isUp, pause } from './serve/probe.mjs';
import { readRecord, dropRecord, records, startDetached, stopTree, running, ownership, tail, filesOf } from './serve/process.mjs';

export const DEFAULT_TIMEOUT_S = 100;
const UP = ['started', 'running', 'reused'];
const FIELD = { playground: 'ui.playgrounds[].start', storybook: 'ui.storybookStart', service: 'ui.services[].start' };
const FIX = Object.fromEntries(Object.entries(FIELD).map(([k, v]) => [k, `set ${v}`]));

// Polls until the unit answers, its process exits with an error, or the call's deadline (`late`: still alive then).
async function waitUp(u, { log, child, pid, deadline, seconds }) {
  for (;;) {
    if (await isUp(u, log)) return { ok: true };
    if (child?.exit && child.exit.code !== 0) return { ok: false, why: `its command exited (${child.exit.error || `code ${child.exit.code}`})` };
    if (!child && pid && !running(pid)) return { ok: false, why: 'its process ended' };
    if (Date.now() > deadline) return { ok: false, late: true, why: `it did not answer within the call's ${Math.round(seconds)} s` };
    await pause(500);
  }
}

const AGAIN = (name) => `run serve.mjs again or serve.mjs status; serve.mjs stop ${name} ends it`;

// Whether something answers for the unit now: its port takes connections, or its health URL answers (a URL on
// another port than the unit's), so a server already up is never started a second time and then taken for the new one.
async function answering(u) {
  if (u.port && await portOpen(u.port)) return true;
  return !!u.health && urlAnswers(u.health);
}

// In a slot other than 0, a start that never passes {port} may listen on its default port, another worktree's. Said
// once per start command (at its first start here, and in status while it is down), with what to change.
export const portNote = (u) => {
  const fixed = u.port && u.slotPort && u.port !== u.slotPort;
  return `its start never passes {port}, so it listens on its default port${fixed ? ` (${u.port}, from its URL)` : ''} instead of this worktree's ${u.slotPort ?? u.port}, where another worktree's server may answer too: add the port flag with {port} (for example --port={port}) to ${FIELD[u.kind]} in the config${fixed ? ', and {port} in its URL' : ''}`;
};
function portNoteOnce(root, slot, u) {
  const f = `${filesOf(root, slot, u.name).record.replace(/\.json$/, '')}.port-note`;
  try { if (fs.readFileSync(f, 'utf8') === u.start) return ''; } catch {}
  try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, u.start); } catch {}
  return portNote(u);
}

// A server this call did not start. In a worktree whose start never passes {port}, the port it answers on is its
// default (its URL's), where the main checkout's or another worktree's server listens: said plainly, with the fix.
export function reusedNote(slot, u) {
  if (slot === 0 || u.ownPort || !u.start) return 'not started by serve.mjs: left as it is';
  const fixed = u.slotPort && u.port && u.port !== u.slotPort;
  const who = fixed ? `another checkout's server (the main checkout's or another worktree's) answers on port ${u.port}, not this worktree's code: left as it is` : 'not started by serve.mjs: left as it is';
  return `${who}; ${portNote(u)}`;
}

async function bring(root, slot, u, deadline, timeoutMs) {
  const base = { name: u.name, kind: u.kind, url: u.url || (u.port ? `localhost:${u.port}` : ''), port: u.port };
  if (u.error) return { ...base, state: 'failed', note: u.error };
  // A record whose process ended, or whose pid now belongs to another process (a reboot reuses pids), is dropped.
  let rec = readRecord(root, slot, u.name);
  if (rec && ownership(rec) !== 'own') { dropRecord(root, slot, u.name); rec = null; }
  const listening = u.port || u.health ? await answering(u) : await isUp(u);
  // Something already listens (the person's own server, or one started here before): used as it is, not restarted,
  // since restarting loses what the person typed into it (restart does that for its own process, when asked).
  if (listening || rec) {
    const w = await waitUp(u, { log: rec?.log, pid: rec?.pid, deadline, seconds: timeoutMs / 1000 });
    const state = rec ? 'running' : 'reused';
    if (w.ok) return { ...base, state, pid: rec?.pid ?? null, log: rec?.log ?? null, note: rec ? '' : reusedNote(slot, u) };
    if (rec && w.late) return { ...base, state: 'starting', pid: rec.pid, log: rec.log, note: `started earlier, still starting: ${AGAIN(u.name)}` };
    return { ...base, state: 'failed', pid: rec?.pid ?? null, log: rec?.log ?? null, note: `${rec ? 'started earlier' : 'its port takes connections'} but ${w.why}`, tail: rec ? tail(rec.log) : '' };
  }
  if (!u.start) return { ...base, state: 'failed', note: `not running and no command to start it: ${FIX[u.kind]}` };
  const own = slot !== 0 && !u.ownPort ? portNoteOnce(root, slot, u) : '';
  const { child, rec: started } = startDetached(root, slot, u);
  const w = await waitUp(u, { log: started.log, child, deadline, seconds: timeoutMs / 1000 });
  if (w.ok) return { ...base, state: 'started', pid: child.exit ? null : started.pid, log: started.log, note: own };
  if (w.late && !child.exit) return { ...base, state: 'starting', pid: started.pid, log: started.log, note: [`${w.why}; still starting as pid ${started.pid}: ${AGAIN(u.name)}`, own].filter(Boolean).join('; ') };
  // Here its command has exited (with an error, or with 0 and nothing answering by the deadline).
  dropRecord(root, slot, u.name);
  return { ...base, state: 'failed', pid: null, log: started.log, note: [w.why, own].filter(Boolean).join('; '), tail: tail(started.log) };
}

// Starts `names` (default: every playground and Storybook) and their needs, wave by wave, within one deadline for
// the whole call: a unit starts once all it needs answer (even after the deadline, so it starts meanwhile); one whose
// need failed is skipped, one whose need is still starting is `waiting`. `pending`: none failed, some not up yet.
export async function serve({ root, config, slot, ports, names = [], timeoutMs = DEFAULT_TIMEOUT_S * 1000 }) {
  const deadline = Date.now() + timeoutMs;
  const units = unitsOf(config, ports);
  const plan = waves(units, names.length ? names : defaultNames(units));
  const results = new Map();
  for (const wave of plan) {
    await Promise.all(wave.map(async (u) => {
      const down = u.needs.filter((n) => !UP.includes(results.get(n)?.state));
      const base = { name: u.name, kind: u.kind, url: u.url, port: u.port };
      if (down.length && down.every((n) => ['starting', 'waiting'].includes(results.get(n)?.state))) results.set(u.name, { ...base, state: 'waiting', note: `not started yet: needs ${down.join(', ')}, still starting; run serve.mjs again` });
      else if (down.length) results.set(u.name, { ...base, state: 'skipped', note: `needs ${down.join(', ')}, which did not come up` });
      else results.set(u.name, await bring(root, slot, u, deadline, timeoutMs));
    }));
  }
  // A command that ended after its server answered (it ran in a shell that was then closed, or handed off and quit):
  // said now, with its log, rather than found later.
  for (const u of plan.flat()) {
    const r = results.get(u.name);
    if (r.state === 'started' && r.pid && !running(r.pid) && !(await isUp(u))) results.set(u.name, { ...r, state: 'failed', note: [`its process ended right after it answered`, r.note].filter(Boolean).join('; '), tail: tail(r.log) });
  }
  const list = plan.flat().map((u) => results.get(u.name));
  const ok = list.every((r) => UP.includes(r.state));
  const pending = !ok && list.every((r) => [...UP, 'starting', 'waiting'].includes(r.state));
  return { slot, results: list, ok, pending };
}

export async function status({ root, config, slot, ports }) {
  const out = [];
  for (const u of unitsOf(config, ports).values()) {
    const rec = readRecord(root, slot, u.name);
    const own = rec ? ownership(rec) : null;
    const pid = own === 'own' ? rec.pid : null;
    const up = u.error ? false : u.port || u.health ? await answering(u) : await isUp(u);
    // A server started here whose process ended (a sandboxed shell that ended, a closed window): said with its log.
    const note = u.error || [own === 'gone' ? 'started by serve.mjs, but its process ended: see its log' : own === 'other' ? `pid ${rec.pid} is now another process (record from an earlier boot or start)` : '',
      !up && slot !== 0 && !u.ownPort && u.start ? portNote(u) : ''].filter(Boolean).join('; ');
    out.push({ name: u.name, kind: u.kind, url: u.url, port: u.port, up, pid, log: rec?.log ?? null, ...(note ? { note } : {}), ...(own === 'gone' && !up ? { tail: tail(rec.log, 10) } : {}) });
  }
  return { slot, results: out };
}

export async function stop({ root, slot, names = [], all = false }) {
  const pick = all ? records(root, slot).map((r) => r.name) : names;
  const out = [];
  for (const name of pick) {
    const rec = readRecord(root, slot, name);
    if (!rec) { out.push({ name, state: 'left', note: 'not started by serve.mjs: left as it is' }); continue; }
    const own = ownership(rec);
    // A pid that cannot be confirmed as the one started here is never killed: after a reboot it can be anyone's.
    if (own === 'other') {
      dropRecord(root, slot, name);
      out.push({ name, state: 'refused', pid: rec.pid, note: `pid ${rec.pid} is not the process serve.mjs started (another boot or start time): left running, record dropped` });
      continue;
    }
    const was = own === 'own' && await stopTree(rec.pid);
    dropRecord(root, slot, name);
    out.push({ name, state: was ? 'stopped' : 'not running', pid: rec.pid });
  }
  return { slot, results: out };
}

// Stops the named units' own processes (as stop does) and starts them again (as serve does), with what they need.
// `all`: every unit this checkout recorded. A name the config does not have throws before anything is stopped.
// After the stop, each stopped unit's port must be free before the start (bounded by `freeWaitMs`): a child that
// outlived its group leader and still holds the port would otherwise answer, and the restart would report `reused`.
// A port still held is reported as failed, with what to do.
export async function restart({ root, config, slot, ports, names = [], all = false, timeoutMs = DEFAULT_TIMEOUT_S * 1000, freeWaitMs = 10000 }) {
  const units = unitsOf(config, ports);
  const pick = all ? records(root, slot).map((r) => r.name).filter((n) => units.has(n)) : names;
  waves(units, pick);
  const stopped = new Map((await stop({ root, slot, names: pick })).results.map((x) => [x.name, x]));
  if (!pick.length) return { slot, results: [], ok: true, pending: false };
  const held = new Set();
  await Promise.all(pick.filter((n) => stopped.get(n)?.state === 'stopped' && units.get(n)?.port).map(async (n) => {
    const port = units.get(n).port;
    const until = Date.now() + freeWaitMs;
    while (await portOpen(port)) {
      if (Date.now() > until) { held.add(n); return; }
      await pause(200);
    }
  }));
  const r = await serve({ root, config, slot, ports, names: pick, timeoutMs });
  const said = { stopped: 'restarted: its process was stopped first', left: 'not started by serve.mjs, so not stopped' };
  r.results = r.results.map((x) => {
    if (held.has(x.name)) return { ...x, state: 'failed', pid: null, note: `its process was stopped, but port ${x.port} was still taken ${Math.round(freeWaitMs / 1000)} s later (a child process that outlived it, or another program), so what answers there is not a new start: stop the process on port ${x.port}, then serve.mjs restart ${x.name}` };
    const s = stopped.get(x.name);
    const why = s?.state === 'refused' ? s.note : s?.state === 'left' && x.state !== 'reused' ? '' : said[s?.state] || '';
    return why ? { ...x, note: [why, x.note].filter(Boolean).join('; ') } : x;
  });
  if (held.size) { r.ok = false; r.pending = false; }
  return r;
}

function describe(r) {
  const lines = [`slot ${r.slot}`];
  for (const x of r.results) {
    const state = 'state' in x ? x.state : x.up ? 'up' : 'down';
    lines.push([x.name.padEnd(16), state.padEnd(9), x.url || '', x.pid ? `pid ${x.pid}` : '', x.log ? `log ${x.log}` : '', x.note || ''].filter(Boolean).join('  '));
    if (x.tail) lines.push(x.tail.split('\n').map((l) => `    ${l}`).join('\n'));
  }
  return lines.join('\n');
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'all']);
  const print = (r) => console.log(flags.json ? JSON.stringify(r, null, 2) : describe(r));
  const { root, config } = loadConfig();
  const { slot, ports } = currentPorts();
  try {
    if (_[0] === 'status') print(await status({ root, config, slot, ports }));
    else if (_[0] === 'stop') {
      if (!flags.all && _.length < 2) { console.error('Usage: serve.mjs stop <name...> | --all [--json]'); process.exit(2); }
      print(await stop({ root, slot, names: _.slice(1), all: !!flags.all }));
    } else {
      const timeoutMs = Number(flags.timeout || DEFAULT_TIMEOUT_S) * 1000;
      if (!(timeoutMs > 0)) { console.error('--timeout takes seconds'); process.exit(2); }
      if (_[0] === 'restart' && !flags.all && _.length < 2) { console.error('Usage: serve.mjs restart <name...> | --all [--timeout <s>] [--json]'); process.exit(2); }
      const r = _[0] === 'restart' ? await restart({ root, config, slot, ports, names: _.slice(1), all: !!flags.all, timeoutMs }) : await serve({ root, config, slot, ports, names: _, timeoutMs });
      print(r);
      process.exit(r.ok ? 0 : r.pending ? 3 : 1);
    }
  } catch (e) { console.error(e.message); process.exit(2); }
}
