#!/usr/bin/env node
// For shell graders: did the run call a tool whose input matches a pattern? Reads only tool calls from
// .edd/trace.jsonl (never tool results, which can quote skill text). Shell graders get it as $EDD_RAN.
// Usage: $EDD_RAN <regex> [--tool Bash] [--not] [--before <regex>]
//   Exit 0 when the answer is yes (or no, with --not). With --before, yes means a matching call came
//   before the first call matching the second pattern (or the second never came).
//   Exit 77 when the run has no trace (local subagent runs): the grader reads as "needs a trace", not as a fail.
import fs from 'node:fs';

const args = process.argv.slice(2);
const not = args.includes('--not');
const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const tool = val('--tool') || 'Bash';
const before = val('--before');
const pattern = new RegExp(args.find((a, i) => !a.startsWith('--') && !['--tool', '--before'].includes(args[i - 1])));
const tracePath = '.edd/trace.jsonl';
if (!fs.existsSync(tracePath) || !fs.statSync(tracePath).size) { console.error('no trace'); process.exit(77); }
const calls = [];
for (const line of fs.readFileSync(tracePath, 'utf8').split('\n')) {
  let e; try { e = JSON.parse(line); } catch { continue; }
  for (const b of e.message?.content || []) {
    if (b.type !== 'tool_use' || (tool !== '*' && b.name !== tool)) continue;
    calls.push(b.name === 'Bash' ? String(b.input?.command || '') : JSON.stringify(b.input || {}));
  }
}
let yes;
if (before) {
  const stop = new RegExp(before);
  const first = calls.findIndex((c) => pattern.test(c));
  const other = calls.findIndex((c) => stop.test(c));
  yes = first >= 0 && (other < 0 || first < other);
} else {
  const hits = calls.filter((c) => pattern.test(c));
  if (hits.length) console.error(hits.map((h) => h.slice(0, 160)).join('\n'));
  yes = hits.length > 0;
}
process.exit(yes !== not ? 0 : 1);
