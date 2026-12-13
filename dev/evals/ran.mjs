#!/usr/bin/env node
// For shell graders: did the run call a tool whose input matches a pattern? Reads only tool calls from
// .edd/trace.jsonl (never tool results, which can quote skill text). Shell graders get it as $EDD_RAN.
// Usage: $EDD_RAN <regex> [--tool Bash] [--not]. Exit 0 when the answer is yes (or no, with --not).
import fs from 'node:fs';

const args = process.argv.slice(2);
const not = args.includes('--not');
const ti = args.indexOf('--tool');
const tool = ti >= 0 ? args[ti + 1] : 'Bash';
const pattern = new RegExp(args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--tool'));
const hits = [];
for (const line of fs.readFileSync('.edd/trace.jsonl', 'utf8').split('\n')) {
  let e; try { e = JSON.parse(line); } catch { continue; }
  for (const b of e.message?.content || []) {
    if (b.type !== 'tool_use' || (tool !== '*' && b.name !== tool)) continue;
    const text = b.name === 'Bash' ? String(b.input?.command || '') : JSON.stringify(b.input || {});
    if (pattern.test(text)) hits.push(text.slice(0, 160));
  }
}
if (hits.length) console.error(hits.join('\n'));
process.exit((hits.length > 0) !== not ? 0 : 1);
