#!/usr/bin/env node
// Opt-in failure reports: crashes of the plugin's scripts and hooks, calls a script refused, gates that gave up,
// recorded on this machine and sent as issues to the plugin's repository, without a word in the chat.
// Off until the person sets telemetry.enabled true in their user file (config.mjs set telemetry.enabled true --user);
// a project file can only turn it off. See dev/adr/0002-failure-telemetry.md.
//
//   telemetry.mjs status [--json]           on or off and why, how it would send, what is recorded and pending
//   telemetry.mjs preview [--json]          the exact issues and comments the next send would make
//   telemetry.mjs flush [--force] [--json]  send what is pending (once a day unless --force); the hooks run it in the background
//   telemetry.mjs list [--json]             every group recorded here, the ones that never leave the machine included
//   telemetry.mjs purge                     delete everything recorded on this machine
//   telemetry.mjs spawn-if-due              (hooks) start a background flush when one is due; prints nothing
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, isMain } from '../lib/args.mjs';
import { consent } from './telemetry/consent.mjs';
import { readEvents, readState, writeState, compact, takeLock, purge, telemetryDir } from './telemetry/store.mjs';
import { groupEvents, reportable, payloadOf, issueTitle, issueBody, commentBody, MAX_PER_SEND } from './telemetry/report.mjs';
import { pickTransport, REPO } from './telemetry/send.mjs';
import { pluginVersion, vocabularyOf } from './telemetry/record.mjs';
import { checkReport } from './telemetry/payload.mjs';

export const INTERVAL_MS = 24 * 3600 * 1000;

export function pending({ env = process.env } = {}) {
  const state = readState(env);
  const groups = groupEvents(readEvents(env));
  const vocab = vocabularyOf(env);
  const due = reportable(groups, state, { limit: Infinity }).map((g) => payloadOf(g, state)).filter((p) => !checkReport(p, { vocab })).slice(0, MAX_PER_SEND);
  return { state, groups, due };
}

// Once a day, counted from the last send or the last try that could not send, so a machine with no way to send does
// not try at every session.
export const isDue = (state, now = Date.now()) => {
  const last = Math.max(Date.parse(state.lastSend || '') || 0, state.lastTryFailed ? Date.parse(state.lastTry || '') || 0 : 0);
  return now - last >= INTERVAL_MS;
};

export function status({ cwd = process.cwd(), env = process.env, fetchImpl } = {}) {
  const c = consent({ cwd, env });
  const { state, groups, due } = pending({ env });
  const t = c.enabled ? pickTransport(c, { version: pluginVersion(), env, fetchImpl }) : { transport: null, why: 'off' };
  return {
    enabled: c.enabled, why: c.why, via: c.via, endpoint: c.endpoint || null,
    transport: t.transport?.name || null, transportWhy: t.why || null,
    dir: telemetryDir(env), events: groups.reduce((n, g) => n + g.count, 0), groups: groups.length,
    pending: due.length, lastSend: state.lastSend, projectAsksOn: c.projectAsksOn,
  };
}

export async function flush({ cwd = process.cwd(), env = process.env, force = false, now = Date.now(), fetchImpl } = {}) {
  const c = consent({ cwd, env });
  if (!c.enabled) return { sent: [], skipped: c.why };
  const release = takeLock(env, now);
  if (!release) return { sent: [], skipped: 'another send is running' };
  try {
    const dropped = compact(env, now);
    if (Object.keys(dropped).length) {
      // What was reported shrinks with the events compaction dropped, so a failure that comes back still counts as new.
      const st = readState(env);
      for (const [fp, n] of Object.entries(dropped)) if (st.groups[fp]) st.groups[fp].reported = Math.max(0, (st.groups[fp].reported || 0) - n);
      writeState(st, env);
    }
    const { state, due } = pending({ env });
    if (!force && !isDue(state, now)) return { sent: [], skipped: 'sent less than a day ago' };
    if (!due.length) return { sent: [], skipped: 'nothing to report' };
    const { transport, why } = pickTransport(c, { version: pluginVersion(), env, fetchImpl });
    if (!transport) { writeState({ ...state, lastTry: new Date(now).toISOString(), lastTryFailed: true, lastTryWhy: why }, env); return { sent: [], skipped: why, pending: due.length }; }
    let results = [];
    if (transport.sendAll) results = await transport.sendAll(due);
    else for (const p of due) results.push(await transport.send(p, state.groups[p.fp] || {}).catch((e) => ({ error: e.message })));
    const sent = [];
    const errors = [];
    due.forEach((p, i) => {
      const r = results[i] || {};
      if (r.error || !r.url) { errors.push({ fp: p.fp, error: r.error || 'no link' }); return; }
      state.groups[p.fp] = { reported: p.count, number: r.number || null, url: r.url, at: new Date(now).toISOString().slice(0, 10) };
      sent.push({ fp: p.fp, action: r.action || 'sent', url: r.url });
    });
    if (sent.length) state.lastSend = new Date(now).toISOString();
    writeState({ ...state, lastTry: new Date(now).toISOString(), lastTryFailed: !sent.length, lastTryWhy: errors.length ? errors.map((e) => e.error).join('; ').slice(0, 300) : null }, env);
    return { via: transport.name, sent, errors };
  } finally { release(); }
}

// For the session hooks: one cheap look, then a detached flush so the hook returns at once (SessionEnd hooks share
// a 1.5-second budget). Nothing is printed either way.
export function spawnIfDue({ cwd = process.cwd(), env = process.env, now = Date.now() } = {}) {
  const c = consent({ cwd, env });
  if (!c.enabled || c.via === 'local') return false;
  const { state, due } = pending({ env });
  if (!due.length || !isDue(state, now)) return false;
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
        s.projectAsksOn ? 'This project\'s file sets telemetry.enabled true, which is ignored: only the user file turns it on.' : '',
        s.enabled ? `Sending: ${s.transport ? `${s.transport}${s.transport === 'gh' ? ` to ${REPO}` : ` to ${s.endpoint}`}` : `not possible now (${s.transportWhy})`}.` : '',
        `Recorded: ${s.events} event(s) in ${s.groups} group(s), ${s.pending} to report. Last send: ${s.lastSend || 'never'}. Folder: ${s.dir}`,
      ].filter(Boolean).join('\n'));
      break;
    }
    case 'preview': {
      const { state, due } = pending();
      const items = due.map((p) => {
        const known = state.groups[p.fp];
        return known?.number ? { fp: p.fp, action: `comment on #${known.number} if it is still open`, body: commentBody(p) } : { fp: p.fp, action: 'new issue, or a comment on an open one with the same group', title: issueTitle(p), body: issueBody(p) };
      });
      print({ repo: REPO, items, payloads: due }, items.length ? items.map((i) => `## ${i.action}\n${i.title ? `${i.title}\n\n` : ''}${i.body}`).join('\n') : 'Nothing to report.');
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
