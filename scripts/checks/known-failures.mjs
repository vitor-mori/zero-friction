#!/usr/bin/env node
// Known failures: a check failure the person accepted as outside the delivery (an error that also happens without the
// change, which they decided to fix apart), with a reason and an end date, so the exit gate stops blocking on it.
//
// A known failure is not a check name or a project name: it is the exact set of error lines the check printed when
// the person accepted it (normalized: no ANSI codes, no paths of this checkout, no line and column numbers, counts or
// durations; the file each error is in, error codes such as TS2322 and lint rule names stay). The gate
// lets a failing check through only when every error line it prints now is one of those, so a new error in the same
// check, the same project or another project still blocks. Each record ends after `days` (14 by default, 30 at most).
//
// Records live in git's common directory (`<git-common-dir>/zero-friction/known-failures.json`): shared by every
// worktree of the repository on this machine, never committed, never pushed.
//
// Usage:
//   known-failures.mjs add --reason "<why it is accepted>" [--by <who decided>] [--days 14] [--check "<command>"]
//       records the error lines of the last gate failure in this checkout (or of --check, run now)
//   known-failures.mjs list [--json]      every record, with expired ones marked
//   known-failures.mjs remove <id>|--expired
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { tryGit, shCheck, gitCommonDir } from '../lib/run.mjs';

const DAY = 86400000;
export const DEFAULT_DAYS = 14;
export const MAX_DAYS = 30;

// Lines that say what failed: compiler and test errors, failed tasks of an orchestrator, lint problems.
const SIGNAL = /\berror\b|\bfail(ed|ure|s)?\b|✖|✗|×|^\s*[-•]\s+[\w@./-]+:[\w:-]+\s*$/i;
// Noise that a later run prints differently: progress, timings, counts, cache lines.
const NOISE = /^\s*(>|NX\s+(Successfully|Ran target|Running target))|took \d|nx cloud|from cache|^\s*$/i;

export function normalize(line, root = '') {
  let s = String(line).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  if (root) {
    const variants = [root, root.replace(/\\/g, '/'), root.replace(/\//g, '\\')];
    for (const v of variants) s = s.split(v).join('<root>');
  }
  return s
    .replace(/[A-Za-z]:[\\/][^\s'"`]*?[\\/](worktrees?|\.claude)[\\/][^\s'"`\\/]+/g, '<root>')
    .replace(/\\/g, '/')
    .replace(/\b\d+(\.\d+)?\s*(ms|s|m|min)\b/g, '<t>')
    // Where in the file, which moves when lines are added above: file.ts:12:5, file.ts(12,5), a stylish "12:5" column.
    .replace(/(\.[\w]+):\d+(?::\d+)?/g, '$1:<n>')
    .replace(/(\.[\w]+)\(\d+(?:,\d+)?\)/g, '$1(<n>)')
    .replace(/^(\s*)\d+:\d+(?=\s)/, '$1<n>:<n>')
    .replace(/\b(?:line|ln|col(?:umn)?)\s+\d+/gi, (m) => m.replace(/\d+/, '<n>'))
    // Counts in a summary ("5 problems (5 errors, 0 warnings)", "Found 3 errors in 2 files").
    .replace(/\b\d+(?=\s+(problems?|errors?|warnings?|files?|tests?|suites?|failed|passed|failures?|tasks?|projects?)\b)/gi, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
}

// A line that is only a file path: the header ESLint's stylish output prints above that file's problems.
// It starts as a path does (/, C:\, ./, or a first folder name and a slash), so a message that mentions a file
// ("error type error in src/a.js") is not one.
const FILE_HEADER = /^(?:[A-Za-z]:[\\/]|\/|\.{1,2}[\\/]|[\w@.-]+[\\/])[^\t'"`]*\.[\w]+$/;

// Records made before 0.37.0 (no `v`) hold lines in the first format: every number replaced, no file header carried.
// They are compared with the output normalised that way, so the failures the person accepted keep matching after the
// upgrade until they expire.
export const FORMAT = 2;
export function normalizeV1(line, root = '') {
  let s = String(line).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  if (root) {
    const variants = [root, root.replace(/\\/g, '/'), root.replace(/\//g, '\\')];
    for (const v of variants) s = s.split(v).join('<root>');
  }
  return s
    .replace(/[A-Za-z]:[\\/][^\s'"`]*?[\\/](worktrees?|\.claude)[\\/][^\s'"`\\/]+/g, '<root>')
    .replace(/\\/g, '/')
    .replace(/\b\d+(\.\d+)?\s*(ms|s|m|min)\b/g, '<t>')
    .replace(/\d+/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
}

// Each error line of a check's output in both formats: { v1, v2 }, without repeats of v2, in order.
function errorEntries(output, root = '') {
  const seen = new Set();
  const out = [];
  let file = '';
  for (const raw of String(output || '').split(/\r?\n/)) {
    const plain = raw.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
    if (FILE_HEADER.test(plain.trimEnd()) && !/\s{2}/.test(plain)) { file = normalize(plain, root); continue; }
    if (!/^\s/.test(plain)) file = plain.trim() ? '' : file;
    if (!SIGNAL.test(raw) || NOISE.test(raw)) continue;
    const body = normalize(raw, root);
    const v2 = file && /^\s+\d+:\d+\s/.test(plain) ? `${file} ${body}` : body;
    if (v2 && !seen.has(v2)) { seen.add(v2); out.push({ v1: normalizeV1(raw, root), v2 }); }
  }
  return out;
}

// The error lines of a check's output, normalized and without repeats, in order. An indented problem under a file
// header carries that file, so the same rule failing in another file is a new line.
export function errorLines(output, root = '') {
  return errorEntries(output, root).map((e) => e.v2);
}

// The lines of the first format, as records without `v` hold them.
export function errorLinesV1(output, root = '') {
  const seen = new Set();
  const lines = [];
  for (const raw of String(output || '').split(/\r?\n/)) {
    if (!SIGNAL.test(raw) || NOISE.test(raw)) continue;
    const n = normalizeV1(raw, root);
    if (n && !seen.has(n)) { seen.add(n); lines.push(n); }
  }
  return lines;
}

export const idOf = (lines) => crypto.createHash('sha1').update(lines.join('\n')).digest('hex').slice(0, 10);

const commonDir = (root) => gitCommonDir(root) || path.join(root, '.git');
export function storeFile(root) { return path.join(commonDir(root), 'zero-friction', 'known-failures.json'); }
export function lastFailureFile(root) {
  const d = tryGit(['rev-parse', '--git-dir'], root);
  const dir = d ? (path.isAbsolute(d) ? d : path.resolve(root, d)) : path.join(root, '.git');
  return path.join(dir, 'zero-friction', 'last-gate-failure.json');
}

export function readKnown(root) {
  try { return JSON.parse(fs.readFileSync(storeFile(root), 'utf8')).failures || []; } catch { return []; }
}
function writeKnown(root, failures) {
  const f = storeFile(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ failures }, null, 2) + '\n');
}
export const expired = (k, now = Date.now()) => !k.expires || Date.parse(k.expires) < now;

// The gate keeps what failed last, so `add` records exactly what the person was shown.
export function saveLastFailure(root, failures) {
  const f = lastFailureFile(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ at: new Date().toISOString(), failures }, null, 2) + '\n');
}

export function addKnown(root, { check, output, reason, by = '', days = DEFAULT_DAYS, now = Date.now() }) {
  if (!reason || !String(reason).trim()) throw new Error('A known failure needs --reason: why the person accepted it.');
  const lines = errorLines(output, root);
  if (!lines.length) throw new Error('The output has no error line to record; nothing was added.');
  const n = Math.min(Math.max(1, Number(days) || DEFAULT_DAYS), MAX_DAYS);
  const rec = {
    id: idOf(lines), v: FORMAT, check, reason: String(reason).trim(), by,
    since: new Date(now).toISOString().slice(0, 10), expires: new Date(now + n * DAY).toISOString().slice(0, 10), lines,
  };
  const all = readKnown(root).filter((k) => k.id !== rec.id);
  all.push(rec);
  writeKnown(root, all);
  return rec;
}

export function removeKnown(root, { id, expiredOnly = false, now = Date.now() }) {
  const all = readKnown(root);
  const keep = all.filter((k) => (expiredOnly ? !expired(k, now) : k.id !== id));
  writeKnown(root, keep);
  return all.length - keep.length;
}

// Splits one failing check into what is known and what is new. `unknown` empty means every error line it printed
// is part of a live record for the same command. An output with no error line counts as unknown: the gate cannot
// tell what failed, so it blocks as before.
// A record of the first format (no `v`) is compared with the output's lines in that format.
export function classify(root, check, output, now = Date.now()) {
  const entries = errorEntries(output, root);
  const lines = entries.map((e) => e.v2);
  const formOf = (k) => ((k.v || 1) >= 2 ? 'v2' : 'v1');
  const has = (k, e) => (k.lines || []).includes(e[formOf(k)]);
  const all = readKnown(root).filter((k) => !k.check || k.check === check);
  const live = all.filter((k) => !expired(k, now));
  const unknown = entries.filter((e) => !live.some((k) => has(k, e))).map((e) => e.v2);
  const matched = live.filter((k) => entries.some((e) => has(k, e)));
  const stale = all.filter((k) => expired(k, now) && entries.some((e) => has(k, e)));
  return { lines, unknown: lines.length ? unknown : ['(no error line found)'], matched, stale };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'expired']);
  const root = path.resolve(flags.root || tryGit(['rev-parse', '--show-toplevel'], process.cwd()) || process.cwd());
  const cmd = _[0];
  if (cmd === 'add') {
    let entries;
    if (flags.check) {
      const r = shCheck(flags.check, root, 300000);
      if (r.ok) { console.error('That check passes now; nothing to record.'); process.exit(1); }
      entries = [{ check: flags.check, output: r.output }];
    } else {
      try { entries = JSON.parse(fs.readFileSync(lastFailureFile(root), 'utf8')).failures; }
      catch { console.error('No gate failure saved in this checkout; pass --check "<command>".'); process.exit(1); }
    }
    try {
      for (const e of entries) {
        const r = addKnown(root, { check: e.check, output: e.output, reason: flags.reason, by: flags.by || '', days: flags.days });
        if (flags.json) console.log(JSON.stringify(r, null, 2));
        else console.log(`known failure ${r.id} until ${r.expires}: ${r.lines.length} error line(s) of "${r.check}"\n  reason: ${r.reason}`);
      }
    } catch (e) { console.error(e.message); process.exit(1); }
  } else if (cmd === 'list') {
    const all = readKnown(root).map((k) => ({ ...k, expired: expired(k) }));
    if (flags.json) console.log(JSON.stringify(all, null, 2));
    else if (!all.length) console.log('No known failures.');
    else for (const k of all) console.log(`${k.id} ${k.expired ? 'EXPIRED ' : ''}until ${k.expires} (since ${k.since}${k.by ? `, ${k.by}` : ''}): ${k.reason}\n  ${k.check}\n  ${k.lines.slice(0, 3).join('\n  ')}${k.lines.length > 3 ? `\n  …+${k.lines.length - 3}` : ''}`);
  } else if (cmd === 'remove') {
    const n = removeKnown(root, { id: _[1], expiredOnly: !!flags.expired });
    console.log(`removed ${n}`);
  } else {
    console.error('Usage: known-failures.mjs add --reason "<why>" [--by <who>] [--days 14] [--check "<command>"] | list [--json] | remove <id>|--expired');
    process.exit(2);
  }
}
