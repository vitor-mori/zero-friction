#!/usr/bin/env node
// Known failures: a check failure the person accepted as outside the delivery (an error that also happens without the
// change, which they decided to fix apart), with a reason and an end date, so the exit gate stops blocking on it.
//
// A known failure is not a check name or a project name: it is the exact set of error lines the check printed when
// the person accepted it (normalized: no ANSI codes, no paths of this checkout, no numbers, no durations). The gate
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
import { tryGit, sh } from '../lib/run.mjs';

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
    .replace(/\d+/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
}

// The error lines of a check's output, normalized and without repeats, in order.
export function errorLines(output, root = '') {
  const seen = new Set();
  const lines = [];
  for (const raw of String(output || '').split(/\r?\n/)) {
    if (!SIGNAL.test(raw) || NOISE.test(raw)) continue;
    const n = normalize(raw, root);
    if (n && !seen.has(n)) { seen.add(n); lines.push(n); }
  }
  return lines;
}

export const idOf = (lines) => crypto.createHash('sha1').update(lines.join('\n')).digest('hex').slice(0, 10);

function commonDir(root) {
  const d = tryGit(['rev-parse', '--git-common-dir'], root);
  if (!d) return path.join(root, '.git');
  return path.isAbsolute(d) ? d : path.resolve(root, d);
}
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
    id: idOf(lines), check, reason: String(reason).trim(), by,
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
export function classify(root, check, output, now = Date.now()) {
  const lines = errorLines(output, root);
  const live = readKnown(root).filter((k) => !expired(k, now) && (!k.check || k.check === check));
  const known = new Set(live.flatMap((k) => k.lines));
  const unknown = lines.filter((l) => !known.has(l));
  const matched = live.filter((k) => k.lines.some((l) => lines.includes(l)));
  const stale = readKnown(root).filter((k) => expired(k, now) && (!k.check || k.check === check) && k.lines.some((l) => lines.includes(l)));
  return { lines, unknown: lines.length ? unknown : ['(no error line found)'], matched, stale };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'expired']);
  const root = path.resolve(flags.root || tryGit(['rev-parse', '--show-toplevel'], process.cwd()) || process.cwd());
  const cmd = _[0];
  if (cmd === 'add') {
    let entries;
    if (flags.check) {
      const r = sh(flags.check, root, 300000);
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
