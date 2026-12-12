// Helpers for Claude Code hook scripts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function readInput() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    return raw.trim() ? JSON.parse(raw) : {};
  } catch { return {}; }
}

export function out(obj) { process.stdout.write(JSON.stringify(obj)); }

export function deny(reason) {
  out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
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
export function resetCounter(name, key) {
  try { fs.unlinkSync(path.join(stateDir(), `${name}-${String(key).replace(/[^\w.-]/g, '_')}.json`)); } catch {}
}
