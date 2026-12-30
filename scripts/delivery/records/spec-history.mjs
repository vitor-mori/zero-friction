// The subject specs a project's change owes a History row, the rows the change adds, and the same row text written
// in several specs.
import fs from 'node:fs';
import path from 'node:path';
import { linesAdded, linesRemoved } from '../../lib/diff/lines.mjs';
import { untrackedOf, WORKSPACE } from './files.mjs';

// The History rows a change adds to a spec: table rows under its History heading (History, Histórico, Historial) that
// the diff adds. A spec edited with no new row was once reported as "History updated".
const HISTORY = /^#{1,6}\s*(history|hist[óo]rico|historial|changelog)\b/i;
export function historyRowsAdded(root, start, file) {
  if (!fs.existsSync(path.join(root, file))) return [];
  const text = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
  const others = untrackedOf(root, [file]);
  const fresh = others.has(file) ? new Set(text) : new Set(linesAdded(root, start, file));
  const rows = [];
  let inHistory = false;
  for (const l of text) {
    if (/^#{1,6}\s/.test(l)) { inHistory = HISTORY.test(l); continue; }
    if (!inHistory || !l.trim().startsWith('|') || /^\|[\s:|-]+\|?\s*$/.test(l.trim())) continue;
    if (fresh.has(l)) rows.push(l.trim());
  }
  // The header row of a new table is not a History entry.
  return rows.filter((r, i) => !(i === 0 && others.has(file) && /\|\s*(date|data|fecha)\s*\|/i.test(r)));
}

// The specs of one project's change: the ones whose targets match, else, with no targets, a subject folder named after
// the project or after a folder or file stem of a changed file (`src/lib/select/select.component.ts` ->
// `components/select/spec.md`). `names` are those subject names, also used to find specs in other formats; `covers`
// maps each spec to the changed files it covers (its targets match them, or they carry its subject's name).
export function subjectSpecs(ctx, g) {
  const p = g.project;
  const specs = [...g.specs];
  const covers = new Map();
  const skip = ['src', 'lib', 'libs', 'apps', 'projects', 'app', 'root'];
  const namesOf = (f) => [...f.split('/').slice(0, -1), f.split('/').pop().split('.')[0]].filter((x) => x && x.length > 2 && !skip.includes(x));
  const names = new Set([p?.name, ...g.files.flatMap(namesOf)].filter((x) => x && x.length > 2 && !skip.includes(x)));
  if (specs.length) {
    for (const [f, list] of g.specsOf || []) for (const s of list) covers.set(s, [...(covers.get(s) || []), f]);
  } else {
    for (const s of ctx.allSpecs) {
      const subject = s.split('/').slice(-2, -1)[0];
      if (!names.has(subject)) continue;
      specs.push(s);
      covers.set(s, subject === p?.name ? [...g.files] : g.files.filter((f) => namesOf(f).includes(subject)));
    }
  }
  return { names, specs, covers };
}

// A file many subjects share: a workspace or project config (nx.json, package.json, project.json, a tsconfig, a
// pipeline), or a config file (JSON, YAML, TOML) the targets of two or more specs match, outside the spec's own subject
// folder. A spec that covers it covers only part of it. A source file two specs' targets match is each one's own: a
// component that two subjects' globs reach still owes both their rows.
const SHARED = /(^|\/)(project\.json|package\.json|tsconfig[\w.-]*\.json|angular\.json|\.eslintrc[\w.]*|eslint\.config\.[cm]?[jt]s|vite(st)?\.config\.[cm]?[jt]s|jest\.config\.[cm]?[jt]s|playwright\.config\.[cm]?[jt]s)$/;
const CONFIG = /(^|\/)(project\.json|nx\.json|package\.json|tsconfig[^/]*|[^/]+\.(json|jsonc|ya?ml|toml))$/i;
export function isShared(g, f, spec = '') {
  if (WORKSPACE.test(f) || SHARED.test(f)) return true;
  if (!CONFIG.test(f) || (g.specsOf?.get(f) || []).length < 2) return false;
  const subject = spec.split('/').slice(-2, -1)[0];
  return !(subject && f.split('/').slice(0, -1).includes(subject));
}

// Words of a text, camelCase and kebab-case split, lower case, a plural s dropped ("devPorts" -> dev, port).
const words = (text) => String(text).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w));
const GENERIC = new Set(['dev', 'app', 'lib', 'config', 'project', 'workspace', 'core', 'shared', 'common', 'base', 'main', 'util', 'doc', 'spec', 'the', 'and', 'for', 'new', 'all']);
const escape = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// What a spec names as its own: the words of its subject (dev-ports -> port) and the distinctive names it writes in
// code form (`NX_PORT`, `portShift`, `{port}`, `6017`: a digit, an underscore, a camelCase join, braces or a colon),
// not file names or paths, which it may only mention.
export function specTerms(root, spec) {
  const subject = spec.split('/').slice(-2, -1)[0] || '';
  const subjectWords = [...new Set(words(subject).filter((w) => w.length >= 3 && !GENERIC.has(w)))];
  let text = '';
  try { text = fs.readFileSync(path.join(root, spec), 'utf8'); } catch {}
  const names = [...new Set([...text.matchAll(/`([^`\n]{3,60})`/g)].map((m) => m[1].trim())
    .filter((x) => /^[\w${}:.@-]+$/.test(x) && !/\.(json|ya?ml|[cm]?[jt]sx?|md|html|s?css|java|toml|xml|gradle|kts)$/i.test(x))
    .filter((x) => /\d|_|[a-z][A-Z]|[{}:]/.test(x)))];
  return { subjectWords, names };
}

// Whether the lines a change adds or removes in `files` name something the spec names as its own.
export function touchesSubject(root, start, spec, files) {
  const { subjectWords, names } = specTerms(root, spec);
  if (!subjectWords.length && !names.length) return true;
  const untracked = untrackedOf(root, files);
  const rx = names.map((n) => new RegExp(`(?<![\\w$-])${escape(n)}(?![\\w$-])`));
  for (const f of files) {
    let lines;
    if (untracked.has(f)) { try { lines = fs.readFileSync(path.join(root, f), 'utf8').split('\n'); } catch { lines = []; } }
    else lines = [...linesAdded(root, start, f), ...linesRemoved(root, start, f)];
    for (const l of lines) {
      const w = new Set(words(l));
      if (subjectWords.some((t) => w.has(t)) || rx.some((r) => r.test(l))) return true;
    }
  }
  return false;
}

// One item per spec: missing (not changed, or changed with no new History row), check (no row carries the issue key)
// or present. The new rows are kept in ctx.historyBySpec for repeatedHistory. A spec that covers only shared files
// (nx.json, a pipeline, a project.json) owes a row only when the change there names its subject: a cache change in
// nx.json once asked the dev-ports spec for a History row although no port changed.
export function specHistory(ctx, name, g, specs, covers = new Map()) {
  const { root, start, inDiff, key } = ctx;
  for (const s of specs) {
    let own = covers.get(s)?.length ? covers.get(s) : g.files;
    if (!inDiff.has(s) && own.every((f) => isShared(g, f, s))) {
      own = own.filter((f) => touchesSubject(root, start, s, [f]));
      if (!own.length) continue;
    }
    const rows = inDiff.has(s) ? historyRowsAdded(root, start, s) : [];
    const noKey = key && rows.length && !rows.some((r) => r.includes(key));
    const shown = own.slice(0, 3).join(', ') + (own.length > 3 ? ', …' : '');
    ctx.push({ kind: 'spec', project: name, file: s, status: !inDiff.has(s) || !rows.length ? 'missing' : noKey ? 'check' : 'present',
      why: !inDiff.has(s) ? `${own.length} file(s) it covers changed (${shown}); a History row when behavior, API, build or a default changed (writing-specs)`
        : !rows.length ? 'the spec changed but its History table has no new row: add one (date, what changed in this subject, why, issue) (writing-specs)'
        : noKey ? `${rows.length} new History row(s), none with the issue key ${key}: put it in the Issue column` : `${rows.length} new History row(s)` });
    if (rows.length) ctx.historyBySpec.set(s, rows);
  }
}

// The same History text in several specs: each subject's row says what changed in that subject.
export function repeatedHistory(ctx) {
  const byText = new Map();
  for (const [spec, rows] of ctx.historyBySpec) for (const r of rows) {
    const t = r.split('|').map((c) => c.trim()).filter(Boolean).slice(1).join(' | ');
    if (!byText.has(t)) byText.set(t, []);
    byText.get(t).push(spec);
  }
  for (const [t, list] of byText) if (list.length > 1) ctx.push({ kind: 'history text', project: '(workspace)', file: list.join(', '), status: 'check', why: `the same History row in ${list.length} specs ("${t.slice(0, 70)}"): write in each what changed in that subject` });
}
