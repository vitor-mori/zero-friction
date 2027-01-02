#!/usr/bin/env node
// Whether the fixes made after a review are small enough to skip the second review (reviewing, "After the fixes"):
// under --max changed lines (default 20) in all, and every changed hunk within --near lines (default 5) of a line a
// finding named. A new file, a deleted file or a file no finding named is not confined, except a test beside a named
// file (fix-size/test-beside.mjs: a regression test for the finding, new or changed), whose lines are counted apart
// under --max-tests (default 3 × --max). Principles 3 and 4 (dev/PRINCIPLES.md): a two-line fix to the line the
// reviewer pointed at once got a whole second reviewer round, and so did one that came with its regression test.
// Usage: fix-size.mjs [--from <ref>] --findings "<path:line>,<path:line>" [--max 20] [--near 5] [--max-tests 60] [--json]
//   --from: the commit the fixes started from (default HEAD: the fixes are uncommitted). The working tree is compared.
// Exit 0 small and confined (skip the second review, and say so in the report), 1 not, 2 usage.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain, list } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { tryGit } from '../lib/run.mjs';
import { testBeside } from './fix-size/test-beside.mjs';

// The changed hunks against `from`, working tree included: [{ file, oldStart, oldCount, added, removed, status }].
export function hunks(root, from = 'HEAD') {
  const out = tryGit(['diff', '-U0', '--no-color', '--no-renames', from], root) ?? '';
  const res = [];
  let file = null; let status = 'modified';
  let cur = null;
  for (const line of out.split('\n')) {
    if (line.startsWith('diff --git ')) { file = null; status = 'modified'; cur = null; continue; }
    if (line.startsWith('new file mode')) status = 'added';
    else if (line.startsWith('deleted file mode')) status = 'deleted';
    else if (line.startsWith('+++ ')) { const p = line.slice(4); if (p !== '/dev/null') file = p.replace(/^b\//, ''); }
    else if (line.startsWith('--- ')) { const p = line.slice(4); if (p !== '/dev/null' && !file) file = p.replace(/^a\//, ''); }
    else if (line.startsWith('@@')) {
      const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (!m) continue;
      cur = { file, status, oldStart: Number(m[1]), oldCount: m[2] === undefined ? 1 : Number(m[2]), added: 0, removed: 0 };
      res.push(cur);
    } else if (cur && line.startsWith('+')) cur.added++;
    else if (cur && line.startsWith('-')) cur.removed++;
  }
  // Fixes in files git does not track yet are new files: not confined to a finding (unless a test beside one). Their
  // lines count as added.
  for (const f of (tryGit(['ls-files', '--others', '--exclude-standard'], root) || '').split('\n').filter(Boolean)) {
    let added = 1;
    try { added = Math.max(1, fs.readFileSync(path.join(root, f), 'utf8').split('\n').filter((l, i, a) => i < a.length - 1 || l).length); } catch {}
    res.push({ file: f, status: 'added', oldStart: 0, oldCount: 0, added, removed: 0 });
  }
  return res;
}

// findings: ["path:line"]. { small, confined, lines, max, outside: [{ file, line, why }] }, plus tests: [{ file, lines }]
// when tests beside the named files changed (their lines are not in `lines`).
export function fixSize(root, findings, { from = 'HEAD', max = 20, near = 5, maxTests = max * 3 } = {}) {
  const named = findings.map((f) => { const m = String(f).match(/^(.+?):(\d+)$/); return m ? { file: m[1].replace(/\\/g, '/').replace(/^\.\//, ''), line: Number(m[2]) } : null; }).filter(Boolean);
  const all = hunks(root, from);
  const isNamed = (file) => named.some((n) => n.file === file || file.endsWith(`/${n.file}`));
  const beside = (h) => h.status !== 'deleted' && !isNamed(h.file) && testBeside(h.file, named);
  const tests = new Map();
  for (const h of all.filter(beside)) tests.set(h.file, (tests.get(h.file) || 0) + h.added + h.removed);
  const hs = all.filter((h) => !beside(h));
  const lines = hs.reduce((n, h) => n + h.added + h.removed, 0);
  const testLines = [...tests.values()].reduce((a, b) => a + b, 0);
  const outside = [];
  for (const h of hs) {
    if (h.status !== 'modified') { outside.push({ file: h.file, line: 0, why: h.status }); continue; }
    const mine = named.filter((n) => n.file === h.file || h.file.endsWith(`/${n.file}`));
    if (!mine.length) { outside.push({ file: h.file, line: h.oldStart, why: 'no finding names this file' }); continue; }
    const lo = h.oldStart; const hi = h.oldStart + Math.max(h.oldCount, 1) - 1;
    if (!mine.some((n) => n.line >= lo - near && n.line <= hi + near)) outside.push({ file: h.file, line: h.oldStart, why: `no finding within ${near} lines` });
  }
  const small = lines > 0 && lines < max && testLines <= maxTests;
  return { small, confined: !outside.length, lines, max, hunks: hs.length, outside, ...(tests.size ? { tests: [...tests].map(([file, n]) => ({ file, lines: n })), maxTests } : {}) };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const findings = list(flags.findings);
  if (!findings.length) { console.error('Usage: fix-size.mjs [--from <ref>] --findings "<path:line>,<path:line>" [--max 20] [--near 5] [--max-tests 60] [--json]'); process.exit(2); }
  const { root } = loadConfig();
  const max = Number(flags.max) || 20;
  const r = fixSize(root, findings, { from: typeof flags.from === 'string' ? flags.from : 'HEAD', max, near: flags.near !== undefined && Number(flags.near) >= 0 ? Number(flags.near) : 5, maxTests: Number(flags['max-tests']) || max * 3 });
  const testLines = (r.tests || []).reduce((n, t) => n + t.lines, 0);
  const withTests = r.tests ? `, plus ${testLines} line(s) of test beside the named files (${r.tests.map((t) => t.file).join(', ')})` : '';
  const skip = r.small && r.confined;
  if (flags.json) console.log(JSON.stringify({ ...r, skipSecondReview: skip }, null, 2));
  else if (skip) console.log(`Small fix: ${r.lines} changed line(s), each next to a line a finding named${withTests}. Skip the second review and say so in the report.`);
  else console.log(`Review the fixes again: ${!r.lines ? 'no change since the given commit' : !r.small ? (r.lines >= r.max ? `${r.lines} changed lines (${r.max} or more)` : `${testLines} lines of test beside the named files (over ${r.maxTests})`) : ''}${!r.small && !r.confined ? '; ' : ''}${!r.confined ? `outside the findings: ${r.outside.slice(0, 4).map((o) => `${o.file}${o.line ? `:${o.line}` : ''} (${o.why})`).join(', ')}` : ''}.`);
  process.exit(skip ? 0 : 1);
}
