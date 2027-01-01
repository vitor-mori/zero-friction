// The local record: one folder per machine, shared by every project and agent (Claude Code, Codex, Gemini CLI).
//   events.jsonl   one cleaned event per line, appended
//   state.json     the last send and, per group, how much was reported and where
// ZF_TELEMETRY_DIR moves it (tests). Nothing here is sent as it is: report.mjs builds the summary from it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MAX_BYTES = 1024 * 1024;
export const KEEP_DAYS = 90;

export function telemetryDir(env = process.env) {
  return env.ZF_TELEMETRY_DIR ? path.resolve(env.ZF_TELEMETRY_DIR) : path.join(os.homedir(), '.zero-friction', 'telemetry');
}
const eventsFile = (env) => path.join(telemetryDir(env), 'events.jsonl');
const stateFile = (env) => path.join(telemetryDir(env), 'state.json');

export function appendEvent(event, env = process.env) {
  const file = eventsFile(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(event)}\n`);
}

export function readEvents(env = process.env) {
  let text = '';
  try { text = fs.readFileSync(eventsFile(env), 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) { if (!line.trim()) continue; try { out.push(JSON.parse(line)); } catch {} }
  return out;
}

// Drops events older than KEEP_DAYS and, past MAX_BYTES, the oldest ones.
export function compact(env = process.env, now = Date.now()) {
  const cut = new Date(now - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  let events = readEvents(env).filter((e) => (e.t || '') >= cut);
  let text = events.map((e) => JSON.stringify(e)).join('\n');
  while (text.length > MAX_BYTES && events.length) { events = events.slice(Math.ceil(events.length / 10)); text = events.map((e) => JSON.stringify(e)).join('\n'); }
  try { fs.mkdirSync(telemetryDir(env), { recursive: true }); fs.writeFileSync(eventsFile(env), text ? `${text}\n` : ''); } catch {}
  return events.length;
}

export function readState(env = process.env) {
  try { return { lastSend: null, groups: {}, ...JSON.parse(fs.readFileSync(stateFile(env), 'utf8')) }; } catch { return { lastSend: null, groups: {} }; }
}

export function writeState(state, env = process.env) {
  const file = stateFile(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, file);
}

// One send at a time across sessions; a lock older than ten minutes is from a send that died.
export function takeLock(env = process.env, now = Date.now()) {
  const file = path.join(telemetryDir(env), 'send.lock');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try { if (now - fs.statSync(file).mtimeMs > 600000) fs.unlinkSync(file); } catch {}
  try { fs.closeSync(fs.openSync(file, 'wx')); return () => { try { fs.unlinkSync(file); } catch {} }; } catch { return null; }
}

export function purge(env = process.env) {
  fs.rmSync(telemetryDir(env), { recursive: true, force: true });
}
