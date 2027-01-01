#!/usr/bin/env node
// Finds code the current work repeats: blocks of added lines that already exist elsewhere in the project (or twice
// in the change). The exit gate runs it when a block or a turn ends, so repetition reaches the agent as data
// instead of depending on it remembering to look.
//   reuse-scan.mjs [--json] [--base main] [--since <commit>] [--files a,b]
// Engines (config reuse.scan): builtin (no dependency; line windows), jscpd, cpd (PMD), command, off.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, isMain, list } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { tryGit, workBase, changedFiles, sh, shellQuote } from '../lib/run.mjs';
import { ownBase } from '../lib/branch-start.mjs';
import { hunkLines } from '../lib/diff/hunks.mjs';

const KEYWORDS = new Set(('abstract as async await boolean break case catch class const continue default def delete do else enum export extends ' +
  'false final finally for from func function get if implements import in instanceof interface is let new null override package private ' +
  'protected public readonly return set static super switch this throw true try type typeof var void while with yield fun val when object ' +
  'record sealed late required String int double bool num List Map Set Future Stream Promise Observable void self None True False elif lambda pass raise').split(' '));

// One line as the scan compares it; '' when it carries no logic (blank, brace, import, comment, lone annotation).
export function normalizeLine(raw, ignoreIdentifiers = false) {
  let l = raw.trim();
  if (!l || /^(\/\/|\/\*|\*|#(?!\{)|<!--|--)/.test(l)) return '';
  l = l.replace(/\s+\/\/.*$/, '').replace(/\s+/g, ' ');
  if (/^[\s{}()[\];,:]*$/.test(l)) return '';
  if (/^(import|package|using|export \* from|export \{[^}]*\} from|@[\w.]+(\([^)]*\))?$|from [\w.]+ import)/.test(l)) return '';
  if (!ignoreIdentifiers) return l;
  return l.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""').replace(/\b\d+(\.\d+)?\b/g, '0').replace(/\b[A-Za-z_$][\w$]*\b/g, (w) => (KEYWORDS.has(w) ? w : 'I'));
}

// Windows of `size` consecutive meaningful lines: { key, start, end, lines: [line numbers] }.
export function windows(text, size, ignoreIdentifiers) {
  const lines = String(text).split(/\r?\n/);
  const kept = [];
  lines.forEach((l, i) => { const n = normalizeLine(l, ignoreIdentifiers); if (n) kept.push({ n, line: i + 1 }); });
  const out = [];
  for (let i = 0; i + size <= kept.length; i++) {
    const slice = kept.slice(i, i + size);
    // A window of the same line repeated (a list of similar entries) is not a reuse finding.
    if (new Set(slice.map((x) => x.n)).size < Math.ceil(size / 2)) continue;
    out.push({ key: slice.map((x) => x.n).join('\n'), start: slice[0].line, end: slice[size - 1].line, lines: slice.map((x) => x.line) });
  }
  return out;
}

// Line numbers added by the work in one file (all of them for a new or untracked file).
export function addedLines(root, from, file) {
  const tracked = tryGit(['ls-files', '--error-unmatch', file], root) != null;
  if (!tracked) return null;
  const diff = (from && tryGit(['diff', '-U0', from, '--', file], root)) ?? tryGit(['diff', '-U0', 'HEAD', '--', file], root) ?? '';
  if (/^new file mode/m.test(diff) || (from && tryGit(['cat-file', '-e', `${from}:${file}`], root) == null)) return null;
  return hunkLines(diff);
}

function touchesChanged(root, from, changed, { file, start, end }) {
  if (!changed.includes(file)) return false;
  const added = addedLines(root, from, file);
  if (!added) return true;
  for (let n = start; n <= end; n++) if (added.has(n)) return true;
  return false;
}

function projectFiles(root, rc) {
  const all = [...new Set([...(tryGit(['ls-files'], root) || '').split('\n'), ...(tryGit(['ls-files', '--others', '--exclude-standard'], root) || '').split('\n')])].filter(Boolean);
  return all.filter((f) => keep(f, rc) && fs.existsSync(path.join(root, f)) && fs.statSync(path.join(root, f)).size < 300000);
}
const keep = (f, rc) => (rc.include || []).some((g) => matches(g, f)) && !(rc.exclude || []).some((g) => matches(g, f)) && !f.startsWith('.zero-friction/') && !f.startsWith('.claude/');

export function builtinScan(root, rc, changed, from) {
  const size = Math.max(3, rc.minLines || 6);
  const index = new Map();
  for (const f of projectFiles(root, rc)) {
    for (const w of windows(fs.readFileSync(path.join(root, f), 'utf8'), size, rc.ignoreIdentifiers)) {
      if (!index.has(w.key)) index.set(w.key, []);
      index.get(w.key).push({ file: f, start: w.start, end: w.end });
    }
  }
  const hits = [];
  for (const f of changed.filter((x) => keep(x, rc) && fs.existsSync(path.join(root, x)))) {
    const added = addedLines(root, from, f);
    for (const w of windows(fs.readFileSync(path.join(root, f), 'utf8'), size, rc.ignoreIdentifiers)) {
      if (added && !w.lines.every((n) => added.has(n))) continue;
      for (const o of index.get(w.key) || []) {
        if (o.file === f && o.start <= w.end && w.start <= o.end) continue;
        hits.push({ file: f, start: w.start, end: w.end, other: o });
      }
    }
  }
  return mergeHits(hits);
}

// Consecutive windows of the same pair of files become one range; a pair found from both sides is kept once.
export function mergeHits(hits) {
  const groups = new Map();
  for (const h of hits.sort((a, b) => a.file.localeCompare(b.file) || a.other.file.localeCompare(b.other.file) || a.start - b.start)) {
    const k = `${h.file}|${h.other.file}`;
    const g = groups.get(k) || [];
    const last = g[g.length - 1];
    if (last && h.start <= last.end + 1 && h.other.start <= last.other.end + 1 && h.other.start >= last.other.start) {
      last.end = Math.max(last.end, h.end); last.other.end = Math.max(last.other.end, h.other.end);
    } else g.push({ file: h.file, start: h.start, end: h.end, other: { ...h.other } });
    groups.set(k, g);
  }
  const out = []; const seen = new Set();
  for (const g of groups.values()) for (const h of g) {
    const id = [`${h.file}:${h.start}`, `${h.other.file}:${h.other.start}`].sort().join('|');
    if (seen.has(id)) continue;
    seen.add(id); out.push({ ...h, lines: h.end - h.start + 1 });
  }
  return out;
}

// The external engine's run, in a temporary folder removed afterwards. `timeoutMs`: at most three minutes.
function externalScan(root, rc, changed, timeoutMs = 180000) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-reuse-'));
  try { return externalScanIn(tmp, root, rc, changed, timeoutMs); } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
}

function externalScanIn(tmp, root, rc, changed, timeoutMs) {
  const touched = (f) => changed.includes(f.replace(/\\/g, '/').replace(`${root.split(path.sep).join('/')}/`, ''));
  const rel = (f) => path.relative(root, path.resolve(root, f)).split(path.sep).join('/');
  if (rc.scan === 'jscpd') {
    const ignore = (rc.exclude || []).join(',');
    const r = sh(`npx --no-install jscpd --silent --min-lines ${rc.minLines || 6} --reporters json --output ${shellQuote(tmp)}${ignore ? ` --ignore ${shellQuote(ignore)}` : ''} .`, root, timeoutMs);
    const file = path.join(tmp, 'jscpd-report.json');
    if (!fs.existsSync(file)) return { error: `jscpd did not run: ${r.output.trim().split('\n').slice(-2).join(' ')}` };
    const dups = JSON.parse(fs.readFileSync(file, 'utf8')).duplicates || [];
    return { hits: dups.map((d) => ({ file: rel(d.firstFile.name), start: d.firstFile.start, end: d.firstFile.end, other: { file: rel(d.secondFile.name), start: d.secondFile.start, end: d.secondFile.end } }))
      .filter((h) => touched(h.file) || touched(h.other.file)).map((h) => ({ ...h, lines: h.end - h.start + 1 })) };
  }
  if (rc.scan === 'cpd') {
    const r = sh(`pmd cpd --minimum-tokens ${rc.minTokens || 100} --dir . --format csv_with_linecount_per_file${rc.ignoreIdentifiers ? ' --ignore-identifiers' : ''} --no-fail-on-violation`, root, timeoutMs);
    if (!r.ok && !/^lines,tokens,occurrences/m.test(r.output)) return { error: `pmd cpd did not run: ${r.output.trim().split('\n').slice(-2).join(' ')}` };
    const hits = [];
    for (const line of r.output.split('\n').filter((l) => /^\d+,\d+,\d+,/.test(l))) {
      const cells = line.split(','); const occ = Number(cells[2]); const parts = [];
      for (let i = 0; i < occ; i++) parts.push({ start: Number(cells[3 + i * 3]), lines: Number(cells[4 + i * 3]), file: rel(cells[5 + i * 3]) });
      for (let i = 1; i < parts.length; i++) hits.push({ file: parts[0].file, start: parts[0].start, end: parts[0].start + parts[0].lines - 1, other: { file: parts[i].file, start: parts[i].start, end: parts[i].start + parts[i].lines - 1 }, lines: parts[0].lines });
    }
    return { hits: hits.filter((h) => touched(h.file) || touched(h.other.file)) };
  }
  const r = sh(String(rc.command || '').replaceAll('{files}', changed.map(shellQuote).join(' ')), root, timeoutMs);
  return { text: r.output.trim() };
}

// { engine, hits: [{ file, start, end, lines, other: { file, start, end } }], text?, error? }
// `since` (a commit: where the session started) counts only the lines changed after it, so the exit gate names copies
// in this session's own lines, not the whole branch's. `deadline` (epoch ms, the exit gate's): the external engine gets
// what is left of it, at most three minutes, and with under 15 seconds left it is skipped for the built-in scan, with
// a note saying so.
export function scan(root, config, { base, files, since, deadline } = {}) {
  const rc = { ...(config.reuse || {}) };
  const engine = rc.scan || 'builtin';
  if (engine === 'off') return { engine, hits: [] };
  const from = since || (base ? workBase(root, base) : ownBase(root, config));
  const changed = files?.length ? files : changedFiles(root, base || config.gitHost?.baseBranch || 'main', from);
  if (!changed.length) return { engine, hits: [] };
  if (engine === 'builtin') return { engine, hits: builtinScan(root, rc, changed, from) };
  const left = deadline ? deadline - Date.now() : 180000;
  if (left < 15000) return { engine: 'builtin', fallbackFrom: engine, note: `${engine} skipped for time (the exit hook's time ran out)`, hits: builtinScan(root, rc, changed, from) };
  const r = externalScan(root, rc, changed, Math.min(180000, left));
  if (r.error) return { engine: 'builtin', fallbackFrom: engine, note: r.error, hits: builtinScan(root, rc, changed, from) };
  // With `since`, an engine's finding counts only when one side of it is in lines changed after it.
  const hits = (r.hits || []).filter((h) => !since || [h, h.other].some((x) => touchesChanged(root, from, changed, x)));
  return { engine, ...r, hits };
}

export function describe(result, max = 8) {
  const lines = result.hits.slice(0, max).map((h) => `- ${h.file}:${h.start}-${h.end} repeats ${h.other.file}:${h.other.start}-${h.other.end} (${h.lines} lines)`);
  if (result.hits.length > max) lines.push(`- and ${result.hits.length - max} more`);
  if (result.text) lines.push(result.text.slice(0, 3000));
  return lines.join('\n');
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const loaded = loadConfig(flags.root || process.cwd());
  const root = typeof flags.root === 'string' ? path.resolve(flags.root) : loaded.root;
  const r = scan(root, loaded.config, { base: typeof flags.base === 'string' ? flags.base : undefined, since: typeof flags.since === 'string' ? flags.since : undefined, files: list(flags.files) });
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else console.log(r.hits.length || r.text ? describe(r, 50) : 'No repeated code in the change.');
}
