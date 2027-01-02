#!/usr/bin/env node
// The release's file edits in one step: the new version in every manifest that carries the plugin's version, and the
// row of the history table at the end of dev/SPEC.md. No git: it prints what changed and the commit title to use.
//   node dev/release.mjs <version> "<change>" [--why "<reason>"] [--title "<commit subject>"] [--date YYYY-MM-DD]
//   node dev/release.mjs --check     the manifests agree on one version, and the history has a row for it
// The manifests are the JSON files at the root and in its dot folders (.claude-plugin/, .codex-plugin/, ...) whose
// top-level "version" is the plugin's, so a new one (a Gemini extension, say) is found without editing this script;
// an entry of marketplace.json's plugins with a version is kept with them. The row goes in the table's own shape
// (| Data | Versão | Mudança | Motivo |), in the person's language as the rest of the spec; --why fills Motivo.
// Exit 0 done or in agreement, 1 the manifests disagree or the history lacks the version (--check), 2 a wrong call.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = /^\d+\.\d+\.\d+$/;
const SKIP = new Set(['.git', '.github', 'node_modules', '.wrangler', '.zero-friction', '.edd']);

export class ReleaseError extends Error {
  constructor(message, code = 2) { super(message); this.code = code; }
}

export const compare = (a, b) => {
  const pa = a.split('.').map(Number); const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
};

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

// [{ file (relative), version }] for every manifest with a version: root *.json and *.json one level into dot folders.
export function manifests(root = ROOT) {
  const files = [];
  const jsonIn = (dir) => { try { return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.json')).map((e) => path.posix.join(dir, e.name)); } catch { return []; } };
  files.push(...jsonIn('.').map((f) => f.replace(/^\.\//, '')));
  for (const e of fs.readdirSync(root, { withFileTypes: true })) if (e.isDirectory() && e.name.startsWith('.') && !SKIP.has(e.name) && e.name !== '.claude') files.push(...jsonIn(e.name));
  const out = [];
  for (const file of files.sort()) {
    const j = readJson(path.join(root, file));
    if (!j || typeof j !== 'object') continue;
    if (typeof j.version === 'string') out.push({ file, version: j.version });
    for (const p of Array.isArray(j.plugins) ? j.plugins : []) if (p && p.name === 'zero-friction' && typeof p.version === 'string') out.push({ file, version: p.version, entry: 'plugins' });
  }
  return out;
}

export const pluginVersion = (root = ROOT) => readJson(path.join(root, '.claude-plugin', 'plugin.json'))?.version || '';

const SPEC = path.join('dev', 'SPEC.md');
const HISTORY = /^## Histórico\s*$/m;

// The versions that have a row in the history table at the end of dev/SPEC.md.
export function historyVersions(root = ROOT) {
  const text = fs.readFileSync(path.join(root, SPEC), 'utf8');
  const at = [...text.matchAll(new RegExp(HISTORY.source, 'gm'))].pop();
  if (!at) return [];
  return text.slice(at.index).split('\n').map((l) => /^\|[^|]*\|\s*([^|]+?)\s*\|/.exec(l)?.[1]).filter((v) => v && VERSION.test(v));
}

const cell = (s) => String(s).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();

export function check(root = ROOT) {
  const found = manifests(root);
  const current = pluginVersion(root);
  const disagree = found.filter((m) => m.version !== current);
  const missingRow = current && !historyVersions(root).includes(current);
  return { version: current, manifests: found, disagree, missingRow: !!missingRow, ok: !!current && !disagree.length && !missingRow };
}

export function release(version, change, { root = ROOT, why = '-', date = new Date().toISOString().slice(0, 10), title = '' } = {}) {
  if (!VERSION.test(version || '')) throw new ReleaseError(`the version must be X.Y.Z, got "${version || ''}".`);
  if (!change || !String(change).trim()) throw new ReleaseError('give the change for the history row: release.mjs <version> "<change>".');
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) throw new ReleaseError(`--date must be YYYY-MM-DD, got "${date}".`);
  const current = pluginVersion(root);
  if (!current) throw new ReleaseError('no version in .claude-plugin/plugin.json.');
  const found = manifests(root);
  const off = found.filter((m) => m.version !== current);
  if (off.length) throw new ReleaseError(`the manifests disagree before the release: ${off.map((m) => `${m.file} ${m.version}`).join(', ')} (plugin.json ${current}). Fix them first (--check).`, 1);
  if (compare(version, current) <= 0) throw new ReleaseError(`${version} is not newer than ${current}.`);
  if (historyVersions(root).includes(version)) throw new ReleaseError(`dev/SPEC.md already has a history row for ${version}.`);
  const changed = [];
  for (const file of [...new Set(found.map((m) => m.file))]) {
    const p = path.join(root, file);
    const text = fs.readFileSync(p, 'utf8');
    // Only the "version" keys that hold the current version change; the file keeps its own formatting.
    const next = text.replace(new RegExp(`("version"\\s*:\\s*")${current.replace(/\./g, '\\.')}(")`, 'g'), `$1${version}$2`);
    if (next !== text) { fs.writeFileSync(p, next); changed.push(file); }
  }
  const specPath = path.join(root, SPEC);
  const spec = fs.readFileSync(specPath, 'utf8');
  const lines = spec.split('\n');
  const head = lines.findLastIndex((l) => HISTORY.test(l));
  if (head < 0) throw new ReleaseError('dev/SPEC.md has no "## Histórico" section.', 1);
  let last = -1;
  for (let i = head + 1; i < lines.length; i++) {
    if (/^\|/.test(lines[i])) last = i;
    else if (last >= 0 && lines[i].trim()) break;
  }
  if (last < 0) throw new ReleaseError('the history table in dev/SPEC.md has no rows.', 1);
  const row = `| ${date} | ${version} | ${cell(change)} | ${cell(why || '-')} |`;
  lines.splice(last + 1, 0, row);
  fs.writeFileSync(specPath, lines.join('\n'));
  changed.push(SPEC);
  return { from: current, version, changed, row, title: title.startsWith(`${version}:`) ? title : `${version}: ${title || '<what changed, in English>'}` };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
  const root = opt('--root') || ROOT;
  try {
    if (args.includes('--check')) {
      const c = check(root);
      for (const m of c.manifests) console.log(`${m.file}${m.entry ? ` (${m.entry})` : ''}: ${m.version}`);
      if (c.missingRow) console.log(`dev/SPEC.md: no history row for ${c.version}`);
      console.log(c.ok ? `In agreement on ${c.version}.` : 'Out of agreement: see the lines above.');
      process.exit(c.ok ? 0 : 1);
    }
    const why = opt('--why'); const title = opt('--title'); const date = opt('--date');
    const [version, change] = args;
    const r = release(version, change, { root, why, title, ...(date ? { date } : {}) });
    console.log(`${r.from} -> ${r.version}`);
    for (const f of r.changed) console.log(`  changed ${f}`);
    console.log(`  history row: ${r.row}`);
    console.log(`Commit and PR title: ${r.title}`);
  } catch (e) {
    console.error(`release: ${e.message}`);
    process.exit(e instanceof ReleaseError ? e.code : 1);
  }
}
