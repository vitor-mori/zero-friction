// Friction in the flow, not only failures: the same plugin call made again and again with the same result, a guard
// or gate stopping the same thing over and over, a standard step typed by hand where a plugin script does it, and the
// exit gate cut off before it finished. Each is recorded when it reaches its count (once per session and agent,
// unless the result changes and the count starts over), as an event of the failure report (record.mjs), so the same cleaning, consent and sending rules hold (dev/adr/0002-failure-telemetry.md).
// Nothing is kept or read when reports are off, and no function here ever throws.
//
//   repeat     a plugin script called by one agent with the same command and the same result SAME_CALL times, each
//              within CALL_WINDOW of the one before
//   loop       a guard denying one agent the same thing SAME_DENIAL times, the same exit-gate failure REPEAT stops in
//              a row (same-failure.mjs), or the exit gate blocking one agent GATE_BLOCKS stops
//   manual     a step the plugin has a script for, typed by hand in a project set up with the plugin
//   cut-short  the exit gate stopped before it finished (its time limit, or the person interrupting the turn)
//
// The per-session counts live in the telemetry folder (flow/, one small file per session, under a hash of the session
// id; commands, outputs and reasons only as hashes) and leave the machine only as the counts of the report. A running
// mark of the exit gate (running/) holds its folder and session while it runs, so a gate that never finished can be
// recorded for the right project; the gate removes it when its process exits. Both are swept after KEEP_DAYS by every
// session start and end, whether reports are on or not.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { consent } from './consent.mjs';
import { record } from './record.mjs';
import { telemetryDir } from './store.mjs';
import { pluginScriptOf } from './classify.mjs';

export const SAME_CALL = 3;
export const SAME_DENIAL = 3;
export const GATE_BLOCKS = 5;
// Scripts made to be called again while something is pending: the same answer twice is their normal use.
export const POLLED = new Set(['scripts/delivery/pr-pipeline.mjs', 'scripts/telemetry/telemetry.mjs', 'scripts/ui/serve.mjs']);
// A repeat counts only when it comes within this time of the one before: reading the same value at the start of each
// task of a long session is not a loop.
export const CALL_WINDOW = 30 * 60 * 1000;
// Days a session's counts are kept.
const KEEP_DAYS = 7;

// The signatures are whole string literals here, so every word of them is in the plugin's vocabulary (vocab.mjs).
export const SIGNATURES = {
  repeat: 'same call with the same result 3 times in one session',
  denied: 'denied 3 times in one session',
  gateBlocks: 'exit checks blocked 5 stops in one session',
  gateSame: 'same check failing the same way 3 stops in a row',
  cutShort: 'exit checks stopped before they finished (time limit or interrupt)',
};

// Standard steps done by hand, by the command that starts a segment of the shell line (after env assignments and rtk).
export const MANUAL = [
  { rx: /^git\s+(?:-[cC]\s+\S+\s+)*push(?![^]*(?:\s--delete\b|\s-d\b|\s--tags\b|\s--dry-run\b|\s-n\b|\s:\S))(?:\s|$)/, script: 'scripts/delivery/push.mjs', signature: 'git push run by hand instead of this script' },
  { rx: /^git\s+(?:-[cC]\s+\S+\s+)*commit(?![^]*\s--no-edit\b)(?:\s|$)/, script: 'scripts/commits/commit.mjs', signature: 'git commit run by hand instead of this script' },
  { rx: /^git\s+(?:-[cC]\s+\S+\s+)*worktree\s+(?:add|remove)(?:\s|$)/, script: 'scripts/worktree/wt.mjs', signature: 'git worktree run by hand instead of this script' },
  // A PR's pipeline watched by hand (sessions looped sleep 60 with gh api …/actions/runs or …/check-runs, or blocked
  // on gh pr checks --watch): pr-pipeline.mjs reads it once and stops the runs a newer push replaced. Only these
  // reads: other gh api calls (comments, a PR's files) and gh run view --log-failed, the log command it prints, stay.
  // Opening and merging a PR have no script on GitHub (delivering, references/github.md), so they are not counted.
  { rx: /^gh\s+pr\s+checks(?:\s|$)/, script: 'scripts/delivery/pr-pipeline.mjs', signature: 'gh pr checks run by hand instead of this script' },
  { rx: /^gh\s+api\s(?:.*\s)?\/?repos\/\S+\/(?:check-runs|actions\/runs)(?=[/?\s]|$)/, script: 'scripts/delivery/pr-pipeline.mjs', signature: 'pipeline runs read by hand instead of this script' },
];

const hash = (s, n = 16) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, n);
const on = (cwd, env) => { try { const c = consent({ cwd, env }); return c.enabled ? c : null; } catch { return null; } };

function dirOf(env, name) {
  const top = telemetryDir(env);
  const dir = path.join(top, name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') for (const d of [top, dir]) { try { if ((fs.statSync(d).mode & 0o077) !== 0) fs.chmodSync(d, 0o700); } catch {} }
  return dir;
}
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };
function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 }); fs.renameSync(tmp, file); } catch { try { fs.unlinkSync(tmp); } catch {} }
}

// Counts one more of `key` in this session's `bucket`. With `result`, a different result starts the count over; with
// `window`, so does a gap longer than it. True only the one time the count reaches `at`.
export function reach({ env = process.env, session = '', bucket, key, at, result = null, window = 0, now = Date.now() }) {
  if (!session) return false;
  const file = path.join(dirOf(env, 'flow'), `${hash(session)}.json`);
  const st = readJson(file);
  const b = st[bucket] && typeof st[bucket] === 'object' ? st[bucket] : {};
  const k = hash(key);
  const cur = b[k];
  const fresh = !cur || (result !== null && cur.r !== result) || (window && now - (cur.t || 0) > window);
  b[k] = { n: fresh ? 1 : (cur.n || 0) + 1, ...(result !== null ? { r: result } : {}), ...(window ? { t: now } : {}) };
  st[bucket] = b;
  writeJson(file, st);
  return b[k].n === at;
}

// The first word after the script in the command, when it reads as a subcommand (status, create, set).
export function subcommandOf(command, source) {
  const base = path.basename(source).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`${base}["']?\\s+([a-z][a-z-]{1,30})(?=\\s|$)`).exec(String(command || '').replace(/\\/g, '/'));
  return m ? m[1] : '';
}

// The segments of a shell line that start a program, with quoted text taken out and env assignments and rtk skipped.
function segments(command) {
  const bare = String(command || '').replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, 'Q');
  return bare.split(/&&|\|\||;|\||\n/).map((s) => s.trim().split(/\s+/).filter(Boolean))
    .map((w) => { let i = 0; while (i < w.length && (/^[A-Za-z_]\w*=\S*$/.test(w[i]) || ['rtk', 'command', 'env', 'time'].includes(w[i]))) i += 1; return w.slice(i).join(' '); })
    .filter(Boolean);
}
export function manualStep(command) {
  for (const seg of segments(command)) for (const m of MANUAL) if (m.rx.test(seg)) return m;
  return null;
}

// A shell call the agent made (PostToolUse or PostToolUseFailure on Bash): a plugin script run with the same command
// and result again and again, or a standard step typed by hand. `output` is what came back (stdout and stderr, or the
// error, or a function that returns it, read only for a plugin script); only its hash is kept. Counts are per agent.
export function trackCall({ command, ok = true, output = '', cwd = process.cwd(), env = process.env, session = '', agent = '', client = 'claude', now = Date.now() } = {}) {
  try {
    const cmd = String(command || '').trim();
    if (!cmd || !session) return null;
    const source = pluginScriptOf(cmd);
    if (source) {
      if (POLLED.has(source) || !on(cwd, env)) return null;
      const text = typeof output === 'function' ? output() : output;
      const result = hash(`${ok ? 0 : 1}\n${String(text || '').slice(0, 20000)}`);
      if (!reach({ env, session, bucket: 'calls', key: `${agent}\n${cmd}`, at: SAME_CALL, result, window: CALL_WINDOW, now })) return null;
      const sub = subcommandOf(cmd, source);
      return record({ kind: 'repeat', source, signature: `${sub ? `${sub}: ` : ''}${SIGNATURES.repeat}` }, { cwd, env, session, client });
    }
    const step = manualStep(cmd);
    if (!step) return null;
    const c = on(cwd, env);
    // Only in a project set up with the plugin, where the skills send this step through the script.
    if (!c?.root) return null;
    if (!reach({ env, session, bucket: 'manual', key: `${agent}\n${step.script}`, at: 1 })) return null;
    return record({ kind: 'manual', source: step.script, signature: step.signature }, { cwd, env, session, client, words: [] });
  } catch { return null; }
}

// A guard's denial (hookio.mjs deny): the same reason, for the same hook, SAME_DENIAL times in one session. The
// signature is the reason's first sentence, cleaned as any recorded text.
export function trackDenial({ source, reason, cwd = process.cwd(), env = process.env, session = '', agent = '', client = 'claude' } = {}) {
  try {
    if (!source || !session || !on(cwd, env)) return null;
    const first = String(reason || '').split(/\r?\n/)[0].split(/(?<=[.:;])\s/)[0].trim().slice(0, 140);
    if (!first || !reach({ env, session, bucket: 'denials', key: `${agent}\n${source}\n${first}`, at: SAME_DENIAL })) return null;
    return record({ kind: 'loop', source, signature: `${first.replace(/[.:;]$/, '')} (${SIGNATURES.denied})` }, { cwd, env, session, client });
  } catch { return null; }
}

// The exit gate held a stop: counted per gate key (session and agent); `repeated` is how many stops in a row the same
// failure came back.
export function trackGateBlock({ key = '', repeated = 0, sameAt = 3, cwd = process.cwd(), env = process.env, session = '', client = 'claude' } = {}) {
  try {
    if (!session || !on(cwd, env)) return null;
    const source = 'hooks/exit-gate.mjs';
    if (repeated >= sameAt && reach({ env, session, bucket: 'gate', key: `${key}\nsame`, at: 1 })) record({ kind: 'loop', source, signature: SIGNATURES.gateSame }, { cwd, env, session, client, words: [] });
    if (reach({ env, session, bucket: 'gate', key: `${key}\nblocks`, at: GATE_BLOCKS })) return record({ kind: 'loop', source, signature: SIGNATURES.gateBlocks }, { cwd, env, session, client, words: [] });
    return null;
  } catch { return null; }
}

// The exit gate's running mark: made before its checks run, removed when its process exits (every process.exit and
// a normal end; a kill for the time limit or an interrupt leaves it). A mark left from an earlier run of the same gate
// (the same session and agent) whose process is gone, or found at the session's end, is a gate that never finished.
const markFile = (env, session, key) => path.join(dirOf(env, 'running'), `${hash(session)}-${hash(key)}.json`);

export function gateStarted({ key, cwd = process.cwd(), env = process.env, session = '', client = 'claude' } = {}) {
  try {
    if (!session || !on(cwd, env)) return () => {};
    const file = markFile(env, session, key);
    if (fs.existsSync(file)) cutShort(file, env);
    writeJson(file, { cwd, session, client, pid: process.pid });
    const done = () => { try { if (readJson(file).pid === process.pid) fs.unlinkSync(file); } catch {} };
    process.once('exit', done);
    return done;
  } catch { return () => {}; }
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; } };

function cutShort(file, env) {
  const mark = readJson(file);
  // A gate still running (another install of the plugin on the same stop) keeps its mark.
  if (mark.pid && mark.pid !== process.pid && alive(mark.pid)) return null;
  try { fs.unlinkSync(file); } catch {}
  if (!mark.cwd || !mark.session) return null;
  return record({ kind: 'cut-short', source: 'hooks/exit-gate.mjs', signature: SIGNATURES.cutShort }, { cwd: mark.cwd, env, session: mark.session, client: mark.client, words: [] });
}

// SessionEnd: the gates of this session that never finished, then this session's counts, which are done.
export function sessionEnded({ env = process.env, session = '' } = {}) {
  try {
    if (!session) return;
    const prefix = `${hash(session)}-`;
    let dir;
    try { dir = path.join(telemetryDir(env), 'running'); } catch { return; }
    for (const f of (() => { try { return fs.readdirSync(dir); } catch { return []; } })()) if (f.startsWith(prefix) && f.endsWith('.json')) cutShort(path.join(dir, f), env);
    try { fs.unlinkSync(path.join(telemetryDir(env), 'flow', `${hash(session)}.json`)); } catch {}
  } catch {}
}

// Counts and marks older than KEEP_DAYS (sessions that ended without a SessionEnd): removed at every session start
// and end (hooks/telemetry.mjs) and by the flush, whether reports are on or not.
export function sweepFlow(env = process.env, now = Date.now()) {
  for (const name of ['flow', 'running']) {
    const dir = path.join(telemetryDir(env), name);
    for (const f of (() => { try { return fs.readdirSync(dir); } catch { return []; } })()) {
      const file = path.join(dir, f);
      try { if (now - fs.statSync(file).mtimeMs > KEEP_DAYS * 86400000) fs.unlinkSync(file); } catch {}
    }
  }
}
