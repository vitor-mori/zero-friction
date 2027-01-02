// Helpers for the plugin's hook scripts. The scripts are written against Claude Code's hook input; readInput turns
// what Codex and Gemini CLI send into the same shape, so one script serves the three:
// - Codex runs the plugin's hooks/hooks.json as it is (same events, ${CLAUDE_PLUGIN_ROOT} set), but reports file
//   edits as tool_name "apply_patch" with the whole patch in tool_input.command.
// - Gemini CLI names the events BeforeTool, AfterTool and AfterAgent and the tools write_file, replace and
//   run_shell_command (its own `gemini hooks migrate --from-claude` uses the same table). Its AfterAgent sends the
//   turn's last answer as prompt_response, which becomes last_assistant_message (Codex's Stop already names it so).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { watchCrashes, PLUGIN_ROOT as TELEMETRY_ROOT } from '../telemetry/telemetry/record.mjs';
import { trackDenial } from '../telemetry/telemetry/flow.mjs';

const GEMINI_EVENTS = { BeforeTool: 'PreToolUse', AfterTool: 'PostToolUse', AfterAgent: 'Stop', BeforeAgent: 'UserPromptSubmit', PreCompress: 'PreCompact' };
const GEMINI_TOOLS = { write_file: 'Write', replace: 'Edit', run_shell_command: 'Bash', read_file: 'Read' };

// The files an apply_patch patch touches, in order: added, updated, deleted and the target of a move.
export function patchFiles(patch) {
  const files = [];
  for (const line of String(patch || '').split(/\r?\n/)) {
    const m = line.match(/^\*\*\* (?:Add|Update|Delete) File: (.+?)\s*$/) || line.match(/^\*\*\* Move to: (.+?)\s*$/);
    if (m && !files.includes(m[1])) files.push(m[1]);
  }
  return files;
}

// Which tool sent the input: 'gemini' (its event names, or ZF_AGENT set by the Gemini extension), 'codex' (an
// apply_patch call, or PLUGIN_ROOT together with something only Codex sends: its PLUGIN_DATA variable or a turn_id
// field) or 'claude'. PLUGIN_ROOT alone is not enough: a person's shell can export it, and a Claude Code session
// then read as Codex.
export function agentOf(raw = {}, env = process.env) {
  if (env.ZF_AGENT) return env.ZF_AGENT;
  if (GEMINI_EVENTS[raw.hook_event_name] || GEMINI_TOOLS[raw.tool_name] && raw.tool_name !== 'read_file') return 'gemini';
  if (raw.tool_name === 'apply_patch') return 'codex';
  if (env.PLUGIN_ROOT && (env.PLUGIN_DATA || raw.turn_id !== undefined)) return 'codex';
  return 'claude';
}

// Claude Code's shape for any of the three: event and tool names, tool_input.file_path for the first file and
// `files` for every file the call writes. The sending tool stays in `client`, its own tool name in `rawTool`.
export function normalizeInput(raw = {}, env = process.env) {
  const client = agentOf(raw, env);
  const input = { ...raw, client, rawTool: raw.tool_name };
  if (client === 'gemini') {
    if (GEMINI_EVENTS[raw.hook_event_name]) input.hook_event_name = GEMINI_EVENTS[raw.hook_event_name];
    if (GEMINI_TOOLS[raw.tool_name]) input.tool_name = GEMINI_TOOLS[raw.tool_name];
    if (input.last_assistant_message == null && typeof raw.prompt_response === 'string') input.last_assistant_message = raw.prompt_response;
  }
  if (raw.tool_name === 'apply_patch') {
    const patch = String(raw.tool_input?.command ?? raw.tool_input?.input ?? (typeof raw.tool_input === 'string' ? raw.tool_input : ''));
    input.files = patchFiles(patch);
    // Only new files is a Write (the generator reminder looks at those); anything else is an Edit.
    input.tool_name = /^\*\*\* (Update|Delete) File:/m.test(patch) ? 'Edit' : 'Write';
    input.tool_input = { ...(typeof raw.tool_input === 'object' ? raw.tool_input : {}), file_path: input.files[0] };
  } else {
    const first = input.tool_input?.file_path || input.tool_input?.notebook_path;
    input.files = first ? [first] : [];
  }
  return input;
}

let current = { client: 'claude' };

export function readInput() {
  let raw = {};
  try {
    const text = fs.readFileSync(0, 'utf8');
    raw = text.trim() ? JSON.parse(text) : {};
  } catch { raw = {}; }
  current = normalizeInput(raw);
  // A crash of the hook is recorded for the opt-in failure report (scripts/telemetry/telemetry.mjs).
  if (process.argv[1]) watchCrashes(process.argv[1], { cwd: current.cwd || process.cwd(), session: () => current.session_id, client: current.client });
  return current;
}

export function out(obj) { process.stdout.write(JSON.stringify(obj)); }

// Stops a tool call before it runs. Claude Code and Codex read hookSpecificOutput; Gemini CLI reads decision.
export function deny(reason) {
  // The opt-in report counts a guard denying the same thing again and again (flow.mjs); the exit gate counts its own.
  try {
    const source = process.argv[1] ? path.relative(TELEMETRY_ROOT, path.resolve(process.argv[1])).replace(/\\/g, '/') : '';
    if (source && source !== 'hooks/exit-gate.mjs') trackDenial({ source, reason, cwd: current.cwd || process.cwd(), session: current.session_id, agent: current.agent_id, client: current.client });
  } catch {}
  if (current.client === 'gemini') out({ decision: 'deny', reason });
  else out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
  process.exit(0);
}

export function block(reason) { out({ decision: 'block', reason }); process.exit(0); }

export function tail(text, max = 3000) {
  const t = String(text || '').trim();
  return t.length > max ? '…' + t.slice(-max) : t;
}

// The name of one of this plugin's own agents: "zero-friction:reviewer" → "reviewer". Any other agent, another
// plugin's "other:reviewer" or a project's own unprefixed "reviewer" among them, gives '': the write denial, report
// format and exit gates meant for this plugin's agents do not reach them. Claude Code names a plugin's agents
// <plugin>:<agent>, and the run-delivery workflow starts them so (agentType 'zero-friction:implementer').
export const PLUGIN_AGENT_PREFIX = 'zero-friction:';
export function agentName(input) {
  const t = String(input?.agent_type || '');
  return t.startsWith(PLUGIN_AGENT_PREFIX) ? t.slice(PLUGIN_AGENT_PREFIX.length) : '';
}

// Agents that only read: the write guard denies them every write, the exit gate does not hold them to the checks.
// Claude Code's own Explore and Plan agents read only too; the write guard leaves them to Claude Code's permissions.
export const READ_ONLY_AGENTS = ['reviewer', 'researcher'];
export const READ_ONLY_BUILTIN = ['Explore', 'Plan'];

// A path as a key: on Windows and macOS the disk ignores case, so C:\Dev and c:\dev name one folder.
export function pathKey(p, platform = process.platform) {
  const r = path.resolve(p);
  return platform === 'win32' || platform === 'darwin' ? r.toLowerCase() : r;
}

// The hooks' records: the plugin's data folder, else a folder of this user's own in the system temp (one shared name
// let another user of the machine read or plant the records), made readable by this user only.
export function fallbackStateDir(env = process.env) {
  let user = '';
  try { user = os.userInfo().username; } catch {}
  user = String(user || env.USER || env.USERNAME || (process.getuid ? process.getuid() : 'user')).replace(/[^\w.-]/g, '_');
  return path.join(os.tmpdir(), `zero-friction-${user}`);
}
export function stateDir() {
  const own = process.env.CLAUDE_PLUGIN_DATA;
  const dir = own || fallbackStateDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!own && process.platform !== 'win32') { try { if ((fs.statSync(dir).mode & 0o077) !== 0) fs.chmodSync(dir, 0o700); } catch {} }
  return dir;
}

// The file of one small record: `<name>-<hash of the key>.json`. Keys hold a session id, an agent id and full paths,
// which made names longer than Windows allows (writeState then failed in silence, and a "once" note came back).
export const keyHash = (key) => crypto.createHash('sha1').update(String(key)).digest('hex').slice(0, 20);
export function stateFile(name, key, ext = '.json') {
  return path.join(stateDir(), `${String(name).replace(/[^\w.-]/g, '_')}-${keyHash(key)}${ext}`);
}

// Per-session counters, so a gate cannot loop forever.
export function bumpCounter(name, key) {
  const file = stateFile(name, key);
  let n = 0;
  try { n = JSON.parse(fs.readFileSync(file, 'utf8')).n || 0; } catch {}
  n += 1;
  try { fs.writeFileSync(file, JSON.stringify({ n })); } catch {}
  return n;
}
// Small per-session records (where a session started, which files an agent wrote), next to the counters.
export function readState(name, key, fallback = null) {
  try { return JSON.parse(fs.readFileSync(stateFile(name, key), 'utf8')); } catch { return fallback; }
}
// Written to a temporary file and renamed, so a hook that reads at the same moment never sees half a file.
export function writeState(name, key, value) {
  const file = stateFile(name, key);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try { fs.writeFileSync(tmp, JSON.stringify(value)); fs.renameSync(tmp, file); } catch { try { fs.unlinkSync(tmp); } catch {} }
}

export function resetCounter(name, key) {
  try { fs.unlinkSync(stateFile(name, key)); } catch {}
}

const LEGACY_STATE = /^(generator|gate|gate-step|reuse|records|units-shown|ready|reinvented-shown|new-component-shown|full-check-note|block-commit|known|finished-wt|finished-wt-refs|start-note|report|handback|session-start|writes|agents)-.+\.json$/;

// Removes records and counters older than `days` (session start calls it): sessions end, their files stay.
export function sweepState(days = 14, now = Date.now()) {
  let removed = 0;
  let dir;
  try { dir = stateDir(); } catch { return 0; }
  for (const f of (() => { try { return fs.readdirSync(dir); } catch { return []; } })()) {
    // Only the hooks' own records (the plugin data folder may hold other things): the hashed names, and the names
    // older versions wrote, which start with a record name.
    if (!/^[\w.-]+-[0-9a-f]{20}\.jsonl?(\.\d+\.\d+\.tmp)?$/.test(f) && !LEGACY_STATE.test(f)) continue;
    const file = path.join(dir, f);
    try { if (now - fs.statSync(file).mtimeMs > days * 86400000) { fs.unlinkSync(file); removed++; } } catch {}
  }
  return removed;
}

// The plugin's base rules (hooks/core.md), as SessionStart and SubagentStart give them. An eval run that measures a
// skill alone (evals.coreRules false) sets ZF_CORE_RULES=off.
export function readCore(env = process.env) {
  if (env.ZF_CORE_RULES === 'off') return '';
  try { return fs.readFileSync(path.join(TELEMETRY_ROOT, 'hooks', 'core.md'), 'utf8').trim(); } catch { return ''; }
}

// Adds lines to the env file Claude Code sources before each Bash command (CLAUDE_ENV_FILE): each line only once (a
// resume, or a second SessionStart hook, runs it again), and on a line of its own when the file does not end in a line
// break. Returns the lines written.
export function appendEnvLines(file, lines) {
  if (!file) return [];
  let have = '';
  try { have = fs.readFileSync(file, 'utf8'); } catch {}
  const present = new Set(have.split(/\r?\n/));
  const fresh = [...new Set(lines)].filter((l) => l && !present.has(l));
  if (fresh.length) fs.appendFileSync(file, `${have && !have.endsWith('\n') ? '\n' : ''}${fresh.join('\n')}\n`);
  return fresh;
}
