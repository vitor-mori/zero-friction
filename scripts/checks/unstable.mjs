#!/usr/bin/env node
// Checks whose tool crashed natively (access violation, segfault and the like) and were run once more by shCheck
// (scripts/lib/run.mjs). A crash is the tool's fault, not the code's: the retry keeps it from failing the gate, and this
// list keeps it from being hidden. Records live in <git-common-dir>/zero-friction/unstable.jsonl (last 200), shared by
// every worktree on this machine, never committed.
//
// Usage: unstable.mjs [--json] [--clear]
//   prints each command with its crashes, how many passed on the retry and the last time; exit 0
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { gitCommonDir } from '../lib/run.mjs';

export function unstableFile(root) {
  const common = gitCommonDir(root);
  return common ? path.join(common, 'zero-friction', 'unstable.jsonl') : null;
}

export function readUnstable(root) {
  const f = unstableFile(root);
  if (!f || !fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// One row per command: { command, crashes, passedOnRetry, failedAgain, kinds, last }.
export function summarize(entries) {
  const by = new Map();
  for (const e of entries) {
    const row = by.get(e.command) || { command: e.command, crashes: 0, passedOnRetry: 0, failedAgain: 0, kinds: [], last: null };
    row.crashes++;
    if (e.passedOnRetry === true) row.passedOnRetry++;
    else if (e.passedOnRetry === false) row.failedAgain++;
    if (!row.kinds.includes(e.crash)) row.kinds.push(e.crash);
    if (!row.last || e.at > row.last) row.last = e.at;
    by.set(e.command, row);
  }
  return [...by.values()].sort((a, b) => b.crashes - a.crashes);
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json', 'clear']);
  const root = process.cwd();
  if (flags.clear) { const f = unstableFile(root); if (f && fs.existsSync(f)) fs.rmSync(f); console.log('Cleared.'); process.exit(0); }
  const rows = summarize(readUnstable(root));
  if (flags.json) console.log(JSON.stringify(rows, null, 2));
  else if (!rows.length) console.log('No check crashed on this machine.');
  else for (const r of rows) console.log(`${r.command}\n  ${r.crashes} crash(es) (${r.kinds.join(', ')}), ${r.passedOnRetry} passed on the retry, ${r.failedAgain} failed again; last ${r.last}`);
  process.exit(0);
}
