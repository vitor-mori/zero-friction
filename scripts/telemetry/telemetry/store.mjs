// The local record: one folder per machine, shared by every project and agent (Claude Code, Codex, Gemini CLI).
//   events.jsonl   one cleaned event per line, appended
//   state.json     the last send and, per group, how much was reported and where
// ZF_TELEMETRY_DIR moves it, only under ZF_TEST=1 (the plugin's tests): a variable a project's settings can set must
// not move the record. The folder is 0700 and its files 0600 where the system has modes. Nothing here is sent as it
// is: report.mjs builds the summary from it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MAX_BYTES = 1024 * 1024;
export const KEEP_DAYS = 90;

export const testMode = (env = process.env) => env.ZF_TEST === '1';

export function telemetryDir(env = process.env) {
  return env.ZF_TELEMETRY_DIR && testMode(env) ? path.resolve(env.ZF_TELEMETRY_DIR) : path.join(os.homedir(), '.zero-friction', 'telemetry');
}

// The folder, made private: 0700 when made, and again when it already existed with wider modes.
function ensureDir(env) {
  const dir = telemetryDir(env);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') { try { if ((fs.statSync(dir).mode & 0o077) !== 0) fs.chmodSync(dir, 0o700); } catch {} }
  return dir;
}
const eventsFile = (env) => path.join(telemetryDir(env), 'events.jsonl');
const stateFile = (env) => path.join(telemetryDir(env), 'state.json');

export function appendEvent(event, env = process.env) {
  ensureDir(env);
  fs.appendFileSync(eventsFile(env), `${JSON.stringify(event)}\n`, { mode: 0o600 });
}

export function readEvents(env = process.env) {
  let text = '';
  try { text = fs.readFileSync(eventsFile(env), 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) { if (!line.trim()) continue; try { out.push(JSON.parse(line)); } catch {} }
  return out;
}

// Drops events older than KEEP_DAYS and, past MAX_BYTES, the oldest ones; rewrites the file only when it drops
// something, through a temporary file and a rename. Returns how many events of each group it dropped, so what was
// already reported can be lowered to match.
export function compact(env = process.env, now = Date.now()) {
  // Copies of the vocabulary that 0.52.0 kept here; it is built in memory now (vocab.mjs).
  try { for (const f of fs.readdirSync(telemetryDir(env))) if (/^vocab-.*\.json$/.test(f)) fs.rmSync(path.join(telemetryDir(env), f), { force: true }); } catch {}
  const cut = new Date(now - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  const all = readEvents(env);
  let events = all.filter((e) => (e.t || '') >= cut);
  let text = events.map((e) => JSON.stringify(e)).join('\n');
  while (text.length > MAX_BYTES && events.length) { events = events.slice(Math.ceil(events.length / 10)); text = events.map((e) => JSON.stringify(e)).join('\n'); }
  const dropped = {};
  if (events.length === all.length) return dropped;
  const kept = new Set(events);
  for (const e of all) if (!kept.has(e) && e.fp) dropped[e.fp] = (dropped[e.fp] || 0) + 1;
  const file = eventsFile(env);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    // Events appended while this ran are read again and kept.
    const late = readEvents(env).slice(all.length);
    fs.writeFileSync(tmp, [...events, ...late].map((e) => `${JSON.stringify(e)}\n`).join(''), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch { try { fs.unlinkSync(tmp); } catch {} return {}; }
  return dropped;
}

export const eventsPath = eventsFile;

export function readState(env = process.env) {
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(stateFile(env), 'utf8')); } catch {}
  const state = { lastSend: null, ...(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}), groups: {} };
  // The file is on disk and could be edited: an issue number goes into an API path, so only a positive integer is kept.
  for (const [fp, g] of Object.entries(raw?.groups && typeof raw.groups === 'object' ? raw.groups : {})) {
    if (!/^[0-9a-f]{12}$/.test(fp) || !g || typeof g !== 'object') continue;
    state.groups[fp] = { ...g, number: Number.isInteger(g.number) && g.number > 0 ? g.number : null };
  }
  return state;
}

export function writeState(state, env = process.env) {
  ensureDir(env);
  const file = stateFile(env);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  // On Windows a rename over a file another process is reading can fail with EPERM for a moment.
  try { fs.renameSync(tmp, file); } catch { try { fs.renameSync(tmp, file); } catch { try { fs.unlinkSync(tmp); } catch {} } }
}

// One send at a time across sessions; a lock older than ten minutes is from a send that died.
export function takeLock(env = process.env, now = Date.now()) {
  const file = path.join(ensureDir(env), 'send.lock');
  try { if (now - fs.statSync(file).mtimeMs > 600000) fs.unlinkSync(file); } catch {}
  try { fs.closeSync(fs.openSync(file, 'wx', 0o600)); return () => { try { fs.unlinkSync(file); } catch {} }; } catch { return null; }
}

export function purge(env = process.env) {
  fs.rmSync(telemetryDir(env), { recursive: true, force: true });
}
