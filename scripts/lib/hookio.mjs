// Helpers for the plugin's hook scripts. The scripts are written against Claude Code's hook input; readInput turns
// what Codex and Gemini CLI send into the same shape, so one script serves the three:
// - Codex runs the plugin's hooks/hooks.json as it is (same events, ${CLAUDE_PLUGIN_ROOT} set), but reports file
//   edits as tool_name "apply_patch" with the whole patch in tool_input.command.
// - Gemini CLI names the events BeforeTool, AfterTool and AfterAgent and the tools write_file, replace and
//   run_shell_command (its own `gemini hooks migrate --from-claude` uses the same table).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

// Which tool sent the input: 'gemini' (its event names, or ZF_AGENT set by the Gemini extension), 'codex'
// (PLUGIN_ROOT, which only Codex sets for plugin hooks, or an apply_patch call) or 'claude'.
export function agentOf(raw = {}, env = process.env) {
  if (env.ZF_AGENT) return env.ZF_AGENT;
  if (GEMINI_EVENTS[raw.hook_event_name] || GEMINI_TOOLS[raw.tool_name] && raw.tool_name !== 'read_file') return 'gemini';
  if (env.PLUGIN_ROOT || raw.tool_name === 'apply_patch') return 'codex';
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
  return current;
}

export function out(obj) { process.stdout.write(JSON.stringify(obj)); }

// Stops a tool call before it runs. Claude Code and Codex read hookSpecificOutput; Gemini CLI reads decision.
export function deny(reason) {
  if (current.client === 'gemini') out({ decision: 'deny', reason });
  else out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
  process.exit(0);
}

export function block(reason) { out({ decision: 'block', reason }); process.exit(0); }

export function tail(text, max = 3000) {
  const t = String(text || '').trim();
  return t.length > max ? '…' + t.slice(-max) : t;
}

// Name of the agent without the plugin prefix: "zero-friction:reviewer" → "reviewer".
export function agentName(input) {
  const t = input.agent_type || '';
  return t.includes(':') ? t.split(':').pop() : t;
}

function stateDir() {
  const dir = process.env.CLAUDE_PLUGIN_DATA || path.join(os.tmpdir(), 'zero-friction');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Per-session counters, so a gate cannot loop forever.
export function bumpCounter(name, key) {
  const file = path.join(stateDir(), `${name}-${String(key).replace(/[^\w.-]/g, '_')}.json`);
  let n = 0;
  try { n = JSON.parse(fs.readFileSync(file, 'utf8')).n || 0; } catch {}
  n += 1;
  fs.writeFileSync(file, JSON.stringify({ n }));
  return n;
}
// Small per-session records (where a session started, which files an agent wrote), next to the counters.
const stateFile = (name, key) => path.join(stateDir(), `${name}-${String(key).replace(/[^\w.-]/g, '_')}.json`);
export function readState(name, key, fallback = null) {
  try { return JSON.parse(fs.readFileSync(stateFile(name, key), 'utf8')); } catch { return fallback; }
}
export function writeState(name, key, value) {
  try { fs.writeFileSync(stateFile(name, key), JSON.stringify(value)); } catch {}
}

export function resetCounter(name, key) {
  try { fs.unlinkSync(path.join(stateDir(), `${name}-${String(key).replace(/[^\w.-]/g, '_')}.json`)); } catch {}
}
