// Java: a folder is a package, so moving classes into folders can make package-private members public. New public
// types or methods in a published library are API: the person decides (a split of one package into ai/relay and
// ai/catalog once made a relay's key lookup public, against the project's own visibility rules). Only what consumers
// can reach counts: a public method of a class that is itself package-private is not API, and a name a decision record
// (ADR) or a spec from before the branch names in code form on a line about visibility or API, or a delivery plan's
// `Decided:` line names, was decided there (a session once asked about twenty "new public" names: an ADR from the day
// before had decided five of them, and the rest were methods of package-private classes; a spec sentence "the relay can
// send a message and get the key" once counted as deciding Relay, send and get).
import fs from 'node:fs';
import path from 'node:path';
import { tryGit, changedFiles } from '../../lib/run.mjs';
import { untrackedOf } from './files.mjs';
import { findDecided } from '../../docs/decided.mjs';

const JAVA_PUBLIC = /^\s*public\s+(?:(?:static|final|abstract|sealed|non-sealed|default|synchronized)\s+)*(?:(class|interface|record|enum)\s+(\w+)|[\w<>?,.\[\]\s]+?\s+(\w+)\s*\()/;
const DECIDED_LINE = /^\s*[-*]?\s*\**Decided:/i;
const TYPE_DECL = /^\s*((?:(?:public|protected|private|static|final|abstract|sealed|non-sealed|strictfp)\s+)*)(class|interface|record|enum|@interface)\s+\w+/;

// Lines (1-based) of a Java source whose declaration consumers can reach: every type around it is public, or an
// interface member (implicitly public). Comments and string literals are skipped when counting braces.
export function reachableLines(text) {
  const reach = new Set();
  const stack = []; // { type: bool, open: bool (reachable inside), iface: bool }
  let pending = null; let inBlock = false;
  const lines = String(text).split(/\r?\n/);
  lines.forEach((raw, i) => {
    let line = raw;
    if (inBlock) { const e = line.indexOf('*/'); if (e < 0) return; line = line.slice(e + 2); inBlock = false; }
    line = line.replace(/\/\*.*?\*\//g, '').replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'/g, '""');
    const c = line.indexOf('//'); if (c >= 0) line = line.slice(0, c);
    const b = line.indexOf('/*'); if (b >= 0) { line = line.slice(0, b); inBlock = true; }
    const types = stack.filter((s) => s.type);
    const inside = types.every((s) => s.open);
    const parent = types.at(-1);
    const t = line.match(TYPE_DECL);
    if (t) {
      const mods = t[1] || '';
      const pub = /\bpublic\b/.test(mods) || (parent?.iface && !/\bprivate\b/.test(mods));
      pending = { type: true, open: inside && pub, iface: /interface/.test(t[2]) };
      if (inside && pub) reach.add(i + 1);
    } else if (inside && (JAVA_PUBLIC.test(line) || (parent?.iface && /^\s*[\w<>?,.\[\]\s]+?\s+\w+\s*\(/.test(line) && !/\b(private|return|new)\b/.test(line)))) reach.add(i + 1);
    for (const ch of line) {
      if (ch === '{') { stack.push(pending || { type: false, open: true, iface: false }); pending = null; }
      else if (ch === '}') stack.pop();
    }
  });
  return reach;
}

// Public Java types and methods the diff adds that consumers can reach and did not have before: [{ file, name }]. A
// declaration counts as new when no removed line of the change declared the same name as public.
export function publicJava(root, start, files) {
  if (!files.length) return [];
  // The whole folder of the changed files, so a file moved away still shows its removed lines.
  const dirs = [...new Set(files.map((f) => f.split('/').slice(0, -1).join('/') || '.'))];
  const scope = [...new Set(dirs.map((d) => d.split('/').slice(0, Math.max(1, d.split('/').length - 2)).join('/')))];
  const diff = tryGit(['diff', '-U0', '--no-renames', start || 'HEAD', '--', ...scope.map((d) => `${d}/*.java`)], root) || '';
  const others = untrackedOf(root, files);
  const untracked = files.filter((f) => others.has(f));
  const added = [];
  const removed = new Set();
  const reachOf = new Map();
  const reach = (f) => { if (!reachOf.has(f)) { let t = ''; try { t = fs.readFileSync(path.join(root, f), 'utf8'); } catch {} reachOf.set(f, reachableLines(t)); } return reachOf.get(f); };
  let file = ''; let n = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) { file = line.startsWith('+++ b/') ? line.slice(6).replace(/\t$/, '') : ''; continue; }
    const h = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (h) { n = Number(h[1]); continue; }
    if (line.startsWith('---')) continue;
    const isAdd = line.startsWith('+');
    const m = (isAdd || line.startsWith('-')) ? line.slice(1).match(JAVA_PUBLIC) : null;
    if (isAdd) n++;
    if (!m) continue;
    const name = m[2] || m[3];
    if (!isAdd) removed.add(name);
    else if (file && reach(file).has(n - 1)) added.push({ file, name });
  }
  for (const f of untracked) {
    const r = reach(f);
    fs.readFileSync(path.join(root, f), 'utf8').split(/\r?\n/).forEach((l, i) => { const m = l.match(JAVA_PUBLIC); if (m && r.has(i + 1)) added.push({ file: f, name: m[2] || m[3] }); });
  }
  return added.filter((a) => !removed.has(a.name));
}

// One item when a published library's change adds public Java types or methods. Names a decision record or spec
// already names are listed as decided there (status check, with the file); only the rest wait for the person.
export function javaVisibility(ctx, name, g) {
  const widened = publicJava(ctx.root, ctx.start, g.files.filter((f) => f.endsWith('.java')));
  if (!widened.length) return;
  const names = [...new Set(widened.map((w) => w.name))];
  let hits = [];
  // A delivery plan's "Decided:" line counts as well as an ADR: the person's answer, recorded where the next session
  // reads it ("Decided: public API of ai/relay ... → OK (Vitor, 2026-12-25)").
  // An ADR or spec counts only where it names the type or member in code form on a line about visibility or API, and
  // only when the branch did not add or change it itself (a record the same work wrote is no earlier decision; the
  // person's answer on this branch goes on the plan's Decided line).
  const own = changedFiles(ctx.root, null, ctx.start || undefined);
  try { hits = findDecided(ctx.root, names, { config: ctx.config || {}, commits: 0, max: 400, visibility: true, exclude: own }).filter((h) => h.kind === 'decision' || h.kind === 'spec' || (h.kind === 'delivery' && DECIDED_LINE.test(h.text))); } catch {}
  const where = new Map();
  for (const h of hits) if (!where.has(h.term.toLowerCase())) where.set(h.term.toLowerCase(), `${h.file}:${h.line}`);
  const decided = names.filter((x) => where.has(x.toLowerCase()));
  const open = names.filter((x) => !where.has(x.toLowerCase()));
  const list = (xs) => xs.slice(0, 4).join(', ') + (xs.length > 4 ? `, +${xs.length - 4}` : '');
  const cites = [...new Set(decided.map((x) => where.get(x.toLowerCase()).split(':')[0]))].slice(0, 3).join(', ');
  if (!open.length) {
    ctx.push({ kind: 'visibility', project: name, file: list(decided), status: 'check', why: `${decided.length} new public Java type(s) or method(s), each named in ${cites}: read it; when it decided their visibility, cite it in the report and do not ask again` });
    return;
  }
  ctx.push({ kind: 'visibility', project: name, file: list(open), status: 'missing',
    why: `${open.length} new public Java type(s) or method(s) consumers can reach in a published library (${widened.filter((w) => open.includes(w.name)).slice(0, 3).map((w) => w.file).join(', ')})${decided.length ? `; ${decided.length} more are decided in ${cites}` : ''}: before asking, run docs/decided.mjs with their names; keep the rest package-private where they were, and ask the person before any becomes public; a split into folders must not widen visibility` });
}
