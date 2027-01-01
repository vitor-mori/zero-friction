#!/usr/bin/env node
// The slash commands the person typed most, from Claude Code's own prompt history on this machine
// (<config folder>/history.jsonl). Only command names and counts come out, never arguments or other prompts, and
// nothing is written or sent. Commands that only steer the session (clear, resume, login...) are left out.
// Usage: node scripts/mods/top-commands.mjs [--days 30] [--limit 5] [--json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';

// Steering commands: a mod or a button would save nothing.
const SESSION = new Set(['clear', 'resume', 'continue', 'exit', 'quit', 'login', 'logout', 'config', 'settings', 'help', 'compact', 'model', 'fast', 'effort', 'mcp', 'plugin', 'reload-plugins', 'permissions', 'hooks', 'agents', 'rewind', 'rename', 'theme', 'vim', 'tui', 'terminal-setup', 'ide', 'doctor', 'btw', 'export', 'copy', 'zf']);

export const historyFile = (env = process.env) => path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'history.jsonl');

export function topCommands(text, { days = 30, limit = 5, now = Date.now() } = {}) {
  const since = now - days * 86400000;
  const counts = new Map();
  for (const line of String(text).split('\n')) {
    if (!line.includes('"/')) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    const m = /^\/([a-z][\w:-]*)(?=\s|$)/i.exec(typeof e?.display === 'string' ? e.display : '');
    if (!m || !(e.timestamp >= since) || SESSION.has(m[1])) continue;
    counts.set(m[1], (counts.get(m[1]) || 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, limit);
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  let text = '';
  try { text = fs.readFileSync(historyFile(), 'utf8'); } catch {}
  const days = Number(flags.days) || 30;
  const rows = topCommands(text, { days, limit: Number(flags.limit) || 5 });
  if (flags.json) console.log(JSON.stringify(rows));
  else console.log(rows.length ? rows.map((r) => `/${r.name} ${r.count}x`).join('\n') : `No commands typed in the last ${days} days.`);
}
