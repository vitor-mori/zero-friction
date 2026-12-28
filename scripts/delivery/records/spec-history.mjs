// The subject specs a project's change owes a History row, the rows the change adds, and the same row text written
// in several specs.
import fs from 'node:fs';
import path from 'node:path';
import { linesAdded } from '../../lib/diff/lines.mjs';
import { untrackedOf } from './files.mjs';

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
// `components/select/spec.md`). `names` are those subject names, also used to find specs in other formats.
export function subjectSpecs(ctx, g) {
  const p = g.project;
  const specs = [...g.specs];
  const names = new Set([p?.name, ...g.files.flatMap((f) => [...f.split('/').slice(0, -1), f.split('/').pop().split('.')[0]])].filter((x) => x && x.length > 2 && !['src', 'lib', 'libs', 'apps', 'projects', 'app', 'root'].includes(x)));
  if (!specs.length) {
    specs.push(...ctx.allSpecs.filter((s) => names.has(s.split('/').slice(-2, -1)[0])));
  }
  return { names, specs };
}

// One item per spec: missing (not changed, or changed with no new History row), check (no row carries the issue key)
// or present. The new rows are kept in ctx.historyBySpec for repeatedHistory.
export function specHistory(ctx, name, g, specs) {
  const { root, start, inDiff, key } = ctx;
  for (const s of specs) {
    const rows = inDiff.has(s) ? historyRowsAdded(root, start, s) : [];
    const noKey = key && rows.length && !rows.some((r) => r.includes(key));
    ctx.push({ kind: 'spec', project: name, file: s, status: !inDiff.has(s) || !rows.length ? 'missing' : noKey ? 'check' : 'present',
      why: !inDiff.has(s) ? `${g.files.length} file(s) of ${name} changed; a History row when behavior, API, build or a default changed (writing-specs)`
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
