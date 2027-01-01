#!/usr/bin/env node
// Opt-in failure reports: crashes of the plugin's scripts and hooks, calls a script refused, gates that gave up,
// recorded on this machine and sent as issues to the plugin's repository, without a word in the chat.
// Off until the person sets telemetry.enabled true in their user file (config.mjs set telemetry.enabled true --user);
// a project file can only turn it off. See dev/adr/0002-failure-telemetry.md.
//
//   telemetry.mjs status [--json]           on or off and why, where it would send, what is recorded and pending
//   telemetry.mjs preview [--json]          where, and the exact issues and comments the next send would make
//   telemetry.mjs flush [--force] [--json]  send what is pending (once a day unless --force); the hooks run it in the background
//   telemetry.mjs list [--json]             every group recorded here, the ones that never leave the machine included
//   telemetry.mjs purge                     delete everything recorded on this machine
//   telemetry.mjs spawn-if-due              (hooks) start a background flush when one is due; prints nothing
//
// Privacy, in short, for the person: PRIVACY.md at the plugin's root.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, isMain } from '../lib/args.mjs';
import { consent } from './telemetry/consent.mjs';
import fs from 'node:fs';
import { readEvents, readState, writeState, compact, takeLock, purge, telemetryDir, eventsPath } from './telemetry/store.mjs';
import { groupEvents, reportable, payloadOf, issueTitle, issueBody, commentBody, MAX_PER_SEND } from './telemetry/report.mjs';
import { pickTransport, destinationOf, REPO } from './telemetry/send.mjs';
import { pluginVersion, vocabularyOf } from './telemetry/record.mjs';
import { checkReport } from './telemetry/payload.mjs';
import { sweepFlow } from './telemetry/flow.mjs';

export const INTERVAL_MS = 24 * 3600 * 1000;

export function pending({ env = process.env } = {}) {
  const state = readState(env);
  const groups = groupEvents(readEvents(env));
  const vocab = vocabularyOf();
  const due = reportable(groups, state, { limit: Infinity }).map((g) => payloadOf(g, state)).filter((p) => !checkReport(p, { vocab })).slice(0, MAX_PER_SEND);
  return { state, groups, due };
}

// Once a day, counted from the last try (a send, a try that could not send, or one that found nothing due), so a
// machine with no way to send does not try at every session and the session hooks stay cheap.
const lastTryOf = (state) => Math.max(Date.parse(state.lastSend || '') || 0, Date.parse(state.lastTry || '') || 0);
export const isDue = (state, now = Date.now()) => now - lastTryOf(state) >= INTERVAL_MS;

export function status({ cwd = process.cwd(), env = process.env, fetchImpl } = {}) {
  const c = consent({ cwd, env });
  const { state, groups, due } = pending({ env });
  const t = c.enabled ? pickTransport(c, { version: pluginVersion(), fetchImpl }) : { transport: null, why: 'off' };
  return {
    enabled: c.enabled, why: c.why, userFile: c.userFile, endpoint: c.endpoint || null, endpointRefused: c.endpointRefused,
    configHomeIgnored: c.configHomeIgnored,
    destination: destinationOf(c),
    transport: t.transport?.name || null, transportWhy: t.why || null,
    dir: telemetryDir(env), events: groups.reduce((n, g) => n + g.count, 0), groups: groups.length,
    pending: due.length, lastSend: state.lastSend, lastTryWhy: state.lastTryFailed ? state.lastTryWhy || null : null, projectAsksOn: c.projectAsksOn,
  };
}

export async function flush({ cwd = process.cwd(), env = process.env, force = false, now = Date.now(), fetchImpl } = {}) {
  const c = consent({ cwd, env });
  if (!c.enabled) return { sent: [], skipped: c.why };
  const release = takeLock(env, now);
  if (!release) return { sent: [], skipped: 'another send is running' };
  try {
    const dropped = compact(env, now);
    sweepFlow(env, now);
    if (Object.keys(dropped).length) {
      // What was reported shrinks with the events compaction dropped, so a failure that comes back still counts as new.
      const st = readState(env);
      for (const [fp, n] of Object.entries(dropped)) if (st.groups[fp]) st.groups[fp].reported = Math.max(0, (st.groups[fp].reported || 0) - n);
      writeState(st, env);
    }
    const at = new Date(now).toISOString();
    const { state, groups, due } = pending({ env });
    if (!force && !isDue(state, now)) return { sent: [], skipped: Date.parse(state.lastSend || '') >= lastTryOf(state) ? 'sent less than a day ago' : 'tried less than a day ago' };
    if (!due.length) { writeState({ ...state, lastTry: at, lastTryFailed: false, lastTryWhy: null }, env); return { sent: [], skipped: 'nothing to report' }; }
    const { transport, why } = pickTransport(c, { version: pluginVersion(), fetchImpl });
    const fail = (reason, extra = {}) => { writeState({ ...state, ...extra, lastTry: at, lastTryFailed: true, lastTryWhy: reason }, env); return { sent: [], skipped: reason, pending: due.length }; };
    if (!transport) return fail(why);
    const results = await transport.sendAll(due);
    const sent = [];
    const errors = [];
    const countOf = Object.fromEntries(groups.map((g) => [g.fp, g.count]));
    due.forEach((p, i) => {
      const r = results[i] || {};
      if (r.error || !r.url) { errors.push({ fp: p.fp, error: String(r.error || 'no link').slice(0, 200) }); return; }
      const number = Number.isInteger(r.number) && r.number > 0 ? r.number : null;
      // What was reported is the group's own count, not the capped one the payload carried.
      state.groups[p.fp] = { reported: countOf[p.fp] ?? p.count, number, url: String(r.url), at: at.slice(0, 10), ...(r.action === 'stopped' ? { stopped: true } : {}) };
      sent.push({ fp: p.fp, action: r.action || 'sent', url: r.url });
    });
    if (sent.length) state.lastSend = at;
    writeState({ ...state, lastTry: at, lastTryFailed: !sent.length, lastTryWhy: errors.length ? errors.map((e) => e.error).join('; ').slice(0, 300) : null }, env);
    return { via: transport.name, sent, errors };
  } finally { release(); }
}

// The one-time line for SessionStart when reports are on and where they go is not the one last announced (first time
// on, another endpoint, a default endpoint an update changed). Null when there is nothing new. Reading it marks it as
// announced.
export function announcement({ cwd = process.cwd(), env = process.env } = {}) {
  const c = consent({ cwd, env });
  if (!c.enabled) return null;
  const state = readState(env);
  const key = `relay|${c.endpoint}`;
  if (state.announced === key) return null;
  const line = `zero-friction failure reports are on: they go to ${destinationOf(c)}. To turn them off: telemetry.enabled false in ${c.userFile}, or ZF_TELEMETRY=off; telemetry.endpoint "" keeps them on this machine. See ${path.join(fileURLToPath(new URL('../..', import.meta.url)), 'PRIVACY.md')}.`;
  writeState({ ...state, announced: key }, env);
  return line;
}

// For the session hooks: one cheap look (no vocabulary, no git, no network), then a detached flush so the hook
// returns at once (SessionEnd hooks share a 1.5-second budget). The flush itself finds what is due. Nothing is
// printed either way.
export function spawnIfDue({ cwd = process.cwd(), env = process.env, now = Date.now() } = {}) {
  const c = consent({ cwd, env });
  if (!c.enabled || !c.endpoint) return false;
  if (!isDue(readState(env), now)) return false;
  try { if (!fs.statSync(eventsPath(env)).size) return false; } catch { return false; }
  // On Windows a detached child ignores windowsHide and flashes a console window, so it is not detached there.
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'flush'], { cwd, env, detached: process.platform !== 'win32', stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
  return true;
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'force']);
  const print = (obj, text) => console.log(flags.json ? JSON.stringify(obj, null, 2) : text);
  switch (_[0]) {
    case 'status': {
      const s = status();
      print(s, [
        `Failure reports: ${s.enabled ? 'on' : 'off'} (${s.why}).`,
        s.configHomeIgnored ? `ZF_CONFIG_HOME is set, but the telemetry keys are read only from ${s.userFile}.` : '',
        s.projectAsksOn ? 'This project\'s file sets telemetry.enabled true, which is ignored: only the user file turns it on.' : '',
        s.endpointRefused ? `telemetry.endpoint ${s.endpointRefused} is ignored: only https:// addresses are used.` : '',
        s.enabled ? `Destination: ${s.destination}.` : '',
        s.enabled ? `Sending now: ${s.transport ? `to ${s.endpoint}` : `no (${s.transportWhy})`}.` : '',
        s.lastTryWhy ? `Last try could not send: ${s.lastTryWhy}.` : '',
        `Recorded: ${s.events} event(s) in ${s.groups} group(s), ${s.pending} to report. Last send: ${s.lastSend || 'never'}. Folder: ${s.dir}`,
      ].filter(Boolean).join('\n'));
      break;
    }
    case 'preview': {
      const s = status();
      const { state, due } = pending();
      const items = due.map((p) => {
        const known = state.groups[p.fp];
        return known?.number ? { fp: p.fp, action: `comment on #${known.number} if it is still open`, body: commentBody(p) } : { fp: p.fp, action: 'new issue, or a comment on an open one with the same group', title: issueTitle(p), body: issueBody(p) };
      });
      const head = `Destination: ${s.destination}.`;
      print({ repo: REPO, destination: s.destination, endpoint: s.endpoint, items, payloads: due }, `${head}\n${items.length ? items.map((i) => `## ${i.action}\n${i.title ? `${i.title}\n\n` : ''}${i.body}`).join('\n') : 'Nothing to report.'}`);
      break;
    }
    case 'flush': {
      const r = await flush({ force: !!flags.force });
      print(r, r.sent.length ? r.sent.map((s) => `${s.action}: ${s.url}`).join('\n') : `Nothing sent: ${r.skipped || (r.errors || []).map((e) => e.error).join('; ') || 'no answer'}.`);
      break;
    }
    case 'list': {
      const { state, groups } = pending();
      const rows = groups.map((g) => ({ kind: g.kind, source: g.source, signature: g.signature, count: g.count, sessions: g.sessions, lastSeen: g.lastSeen, reported: state.groups[g.fp]?.url || null }));
      print(rows, rows.length ? rows.map((r) => `${r.kind}\t${r.count}x/${r.sessions} session(s)\t${r.source}: ${r.signature}${r.reported ? ` (${r.reported})` : ''}`).join('\n') : 'Nothing recorded.');
      break;
    }
    case 'purge': purge(); console.log('Deleted the recorded failures on this machine.'); break;
    case 'spawn-if-due': spawnIfDue(); break;
    default:
      console.error('Usage: telemetry.mjs status|preview|list|flush|purge (see the top of this file).');
      process.exit(2);
  }
}
