#!/usr/bin/env node
// Lists repeated shell commands and repeated questions from Claude Code session logs (jsonl).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot } from '../lib/config.mjs';

export function defaultSessionsDir(root) {
  return path.join(os.homedir(), '.claude', 'projects', root.replace(/[^A-Za-z0-9]/g, '-'));
}

const normCmd = (c) => c.trim().replace(/\s+/g, ' ').replace(/(["'])(?:(?!\1).)*\1/g, '<str>').replace(/\b[0-9a-f]{7,40}\b/g, '<sha>').replace(/\d+/g, '<n>');
const normText = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();

export function analyze(files, minCount = 3) {
  const cmds = new Map(); const asks = new Map();
  const bump = (map, key, session) => { const v = map.get(key) || { count: 0, sessions: new Set() }; v.count++; v.sessions.add(session); map.set(key, v); };
  for (const file of files) {
    const session = path.basename(file, '.jsonl');
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let e; try { e = JSON.parse(line); } catch { continue; }
      const content = e.message?.content;
      if (!Array.isArray(content)) continue;
      for (const c of content) {
        if (e.type === 'assistant' && c.type === 'tool_use' && c.name === 'Bash' && c.input?.command) bump(cmds, normCmd(c.input.command), session);
        if (e.type === 'assistant' && c.type === 'text') for (const q of c.text.split('\n').filter((l) => /\?\s*$/.test(l) && l.length > 15)) bump(asks, normText(q), session);
      }
    }
  }
  const top = (map) => [...map.entries()].filter(([, v]) => v.count >= minCount).sort((a, b) => b[1].count - a[1].count).slice(0, 20)
    .map(([k, v]) => ({ text: k, count: v.count, sessions: v.sessions.size }));
  return { files: files.length, commands: top(cmds), questions: top(asks) };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const dir = flags.dir || defaultSessionsDir(findProjectRoot());
  if (!fs.existsSync(dir)) { console.error(`No session logs at ${dir}. Pass --dir.`); process.exit(1); }
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(dir, f));
  const r = analyze(files, Number(flags.min || 3));
  if (flags.json) { console.log(JSON.stringify(r, null, 2)); process.exit(0); }
  console.log(`${r.files} session(s) read.`);
  console.log('Repeated commands:'); for (const c of r.commands) console.log(`  ${c.count}x in ${c.sessions} session(s): ${c.text}`);
  console.log('Repeated questions:'); for (const q of r.questions) console.log(`  ${q.count}x in ${q.sessions} session(s): ${q.text}`);
}
