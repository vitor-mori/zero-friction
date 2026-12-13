#!/usr/bin/env node
// Compares DS tokens with CSS custom properties and finds raw colors in style files.
// Divergences already listed in a spec's "DS divergences" table are skipped.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, tokensFileOf } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { HEADINGS, tableRows, listSpecs } from '../lib/specs.mjs';

// Flattens W3C design tokens ({ color: { primary: { $value } } }) or plain nested objects to "color-primary": value.
export function flattenTokens(obj, prefix = []) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (k.startsWith('$')) continue;
    if (v && typeof v === 'object' && ('$value' in v || 'value' in v)) out[[...prefix, k].join('-')] = String(v.$value ?? v.value);
    else if (v && typeof v === 'object') Object.assign(out, flattenTokens(v, [...prefix, k]));
    else out[[...prefix, k].join('-')] = String(v);
  }
  return out;
}

const RAW_COLOR = /#[0-9a-fA-F]{3,8}\b|\brgba?\([^)]*\)|\bhsla?\([^)]*\)/g;

export function scanStyles(root, globs) {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (['node_modules', '.git', 'dist', '.claude', '.zero-friction'].includes(e.name)) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { const rel = path.relative(root, p).split(path.sep).join('/'); if (globs.some((g) => matches(g, rel))) files.push(rel); } } };
  walk(root);
  const defined = {}; const used = []; const raw = [];
  for (const rel of files) {
    fs.readFileSync(path.join(root, rel), 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$|\/\*.*?\*\//g, '');
      for (const m of code.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) defined[m[1].slice(2)] = { value: m[2].trim(), file: rel, line: i + 1 };
      for (const m of code.matchAll(/var\(\s*--([\w-]+)/g)) used.push({ name: m[1], file: rel, line: i + 1 });
      const noDefs = code.replace(/--[\w-]+\s*:[^;]+;/g, '');
      for (const m of noDefs.matchAll(RAW_COLOR)) raw.push({ value: m[0], file: rel, line: i + 1 });
    });
  }
  return { files, defined, used, raw };
}

export function acceptedDivergences(specsDir) {
  const out = [];
  for (const f of listSpecs(specsDir)) for (const row of tableRows(fs.readFileSync(f, 'utf8'), HEADINGS.divergences)) if (row[0]) out.push({ spec: f, what: row[0] });
  return out;
}

export function compare(tokens, scan, accepted, prefix = '') {
  const findings = [];
  const acceptedText = accepted.map((a) => a.what.toLowerCase());
  const isAccepted = (...keys) => keys.some((k) => k && acceptedText.some((a) => a.includes(String(k).toLowerCase())));
  for (const [name, value] of Object.entries(tokens)) {
    const css = scan.defined[prefix + name];
    if (!css) { if (!isAccepted(name)) findings.push({ kind: 'missing', token: name, expected: value }); continue; }
    if (css.value.toLowerCase() !== value.toLowerCase() && !/^var\(/.test(css.value) && !isAccepted(name, css.file)) findings.push({ kind: 'different-value', token: name, expected: value, actual: css.value, file: css.file, line: css.line });
  }
  const known = new Set([...Object.keys(tokens).map((t) => prefix + t), ...Object.keys(scan.defined)]);
  for (const u of scan.used) if (!known.has(u.name) && !isAccepted(u.name)) findings.push({ kind: 'unknown-var', token: u.name, file: u.file, line: u.line });
  for (const r of scan.raw) if (!isAccepted(r.value, `${r.file}:${r.line}`)) findings.push({ kind: 'raw-color', value: r.value, file: r.file, line: r.line });
  return findings;
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  const tokensFile = flags.tokens || tokensFileOf(config);
  const tokens = tokensFile ? flattenTokens(JSON.parse(fs.readFileSync(path.resolve(root, tokensFile), 'utf8'))) : {};
  const scan = scanStyles(root, config.designSystem?.styleGlobs || ['**/*.{scss,css}']);
  const findings = compare(tokens, scan, acceptedDivergences(path.join(root, config.paths.specs)), flags.prefix || config.designSystem?.cssPrefix || '');
  if (flags.json) console.log(JSON.stringify({ tokens: Object.keys(tokens).length, files: scan.files.length, findings }, null, 2));
  else if (!findings.length) console.log(`No new divergence (${Object.keys(tokens).length} tokens, ${scan.files.length} style files).`);
  else for (const f of findings) console.log(`${f.kind}: ${f.token || f.value}${f.expected ? ` expected ${f.expected}` : ''}${f.actual ? ` got ${f.actual}` : ''}${f.file ? ` (${f.file}:${f.line})` : ''}`);
  process.exit(findings.length ? 1 : 0);
}
