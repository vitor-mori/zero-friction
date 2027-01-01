#!/usr/bin/env node
// Runs the checks in commands.changedLines and keeps only what they report on lines the work added or changed,
// so a rule the old code does not follow yet still holds for every new line (a ratchet). Whitespace-only
// changes (a formatter's) do not count as changed lines.
// Each check is { name, run, files? }: run gets {files} (the changed files that match `files`, a glob list),
// and must print findings as path:line (eslint unix or compact format, tsc, most linters) or in the stylish
// layout (the path on its own line, then "  line:col message").
// Usage: changed-lines.mjs [--base <ref>] [--json]
// Exit: 0 nothing on changed lines, 1 findings, 2 a check could not run (its output is shown).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { tryGit, changedFiles, shCheck, shellQuote } from '../lib/run.mjs';
import { ownBase } from '../lib/branch-start.mjs';
import { hunkLines } from '../lib/diff/hunks.mjs';

export function changedLinesChecks(config) {
  const list = config.commands?.changedLines;
  return (Array.isArray(list) ? list : []).filter((c) => c && typeof c.run === 'string' && c.run);
}

// { file: Set(lines) | 'all' } for the lines the work added or changed since `base`, whitespace ignored.
export function addedLines(root, base, files) {
  const out = {};
  const untracked = new Set((tryGit(['ls-files', '--others', '--exclude-standard'], root) || '').split('\n').filter(Boolean));
  for (const f of files) {
    if (untracked.has(f)) { out[f] = 'all'; continue; }
    out[f] = hunkLines(tryGit(['diff', '-U0', '-w', '--no-color', base || 'HEAD', '--', f], root) || '');
  }
  return out;
}

const isFile = (root, p) => { try { return fs.statSync(path.resolve(root, p)).isFile(); } catch { return false; } };

// The file and line of a "path:line" or "path(line,col)" finding. The path may hold spaces and letters outside
// ASCII, so each place where a path could start (the line's start, or after a space, quote or bracket) is tried
// from the left, and the first that names an existing file wins: the longest path that exists.
function pathAndLine(line, root) {
  for (const m of line.matchAll(/\.[\p{L}\p{N}_]+(?::|\()(\d+)(?:[:,]\d+)?\)?/gu)) {
    const end = m.index + m[0].length - m[0].replace(/^\.[\p{L}\p{N}_]+/u, '').length;
    const head = line.slice(0, end);
    const starts = [0, ...[...head.matchAll(/[\s'"`([]/g)].map((x) => x.index + 1)];
    for (const s of starts) {
      const p = head.slice(s).replace(/^['"`([]+/, '');
      if (p && isFile(root, p)) return { file: p, line: Number(m[1]) };
    }
  }
  return null;
}

// Findings in a linter's output: [{ file, line, text }]. Paths are made relative to root.
export function parseFindings(output, root) {
  const rel = (p) => { const r = path.isAbsolute(p) ? path.relative(root, p) : p; return r.split(path.sep).join('/').replace(/^\.\//, ''); };
  const found = []; let current = null;
  for (const raw of String(output).split('\n')) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '').replace(/\r$/, '');
    const m = pathAndLine(line, root);
    if (m) { found.push({ file: rel(m.file), line: m.line, text: line.trim() }); continue; }
    const t = line.trim();
    // The stylish layout's header: a line that is only the path of an existing file.
    if (t && isFile(root, t)) { current = rel(t); continue; }
    const s = line.match(/^\s+(\d+):(\d+)\s+\S/);
    if (s && current) found.push({ file: current, line: Number(s[1]), text: t });
  }
  return found;
}

// `deadline` (epoch ms, the exit gate's): each check gets what is left of it, at most five minutes; one with under 15
// seconds left is not run and named in `skipped`.
export function runChangedLines(root, config, { base, deadline } = {}) {
  const checks = changedLinesChecks(config);
  if (!checks.length) return { checks: 0, findings: [], errors: [], skipped: [] };
  // --base moves both the files and the lines: what changed since that ref.
  const from = base || ownBase(root, config);
  const files = changedFiles(root, config.gitHost?.baseBranch || 'main', from).filter((f) => fs.existsSync(path.join(root, f)));
  const lines = addedLines(root, from, files);
  const findings = []; const errors = []; const skipped = [];
  for (const c of checks) {
    const own = files.filter((f) => !c.files || [].concat(c.files).some((g) => matches(g, f)));
    if (!own.length) continue;
    const left = deadline ? deadline - Date.now() : 300000;
    if (left < 15000) { skipped.push(c.name || c.run); continue; }
    const r = shCheck(c.run.replaceAll('{files}', own.map(shellQuote).join(' ')), root, Math.min(300000, left));
    if (deadline && /\bETIMEDOUT\b/.test(r.output)) { skipped.push(c.name || c.run); continue; }
    const all = parseFindings(r.output, root);
    const kept = all.filter((x) => lines[x.file] === 'all' || lines[x.file]?.has(x.line));
    if (!r.ok && !all.length) errors.push({ name: c.name || c.run, output: r.output.trim().split('\n').slice(-15).join('\n') });
    for (const k of kept) findings.push({ check: c.name || c.run, ...k });
  }
  return { checks: checks.length, findings, errors, skipped };
}

export function describeFindings(r) {
  const parts = [];
  if (r.findings.length) parts.push(`On lines you added or changed:\n${r.findings.map((f) => `- [${f.check}] ${f.text}`).join('\n')}`);
  for (const e of r.errors) parts.push(`The check "${e.name}" failed without findings:\n${e.output}`);
  return parts.join('\n\n');
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  const r = runChangedLines(root, config, { base: typeof flags.base === 'string' ? flags.base : undefined });
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else console.log(r.checks ? describeFindings(r) || 'Nothing on changed lines.' : 'No commands.changedLines in the config.');
  process.exit(r.errors.length ? 2 : r.findings.length ? 1 : 0);
}
