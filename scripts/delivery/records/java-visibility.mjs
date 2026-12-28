// Java: a folder is a package, so moving classes into folders can make package-private members public. New public
// types or methods in a published library are API: the person decides (a split of one package into ai/relay and
// ai/catalog once made a relay's key lookup public, against the project's own visibility rules).
import fs from 'node:fs';
import path from 'node:path';
import { tryGit } from '../../lib/run.mjs';
import { untrackedOf } from './files.mjs';

// Public Java types and methods the diff adds and did not have before: [{ file, name }]. A declaration counts as new
// when no removed line of the change declared the same name as public.
const JAVA_PUBLIC = /^\s*public\s+(?:(?:static|final|abstract|sealed|non-sealed|default|synchronized)\s+)*(?:(class|interface|record|enum)\s+(\w+)|[\w<>?,.\[\]\s]+?\s+(\w+)\s*\()/;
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
  let file = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) { file = line.startsWith('+++ b/') ? line.slice(6).replace(/\t$/, '') : ''; continue; }
    const m = (line.startsWith('+') || line.startsWith('-')) && !line.startsWith('+++') && !line.startsWith('---') ? line.slice(1).match(JAVA_PUBLIC) : null;
    if (!m) continue;
    const name = m[2] || m[3];
    if (line.startsWith('-')) removed.add(name); else if (file) added.push({ file, name });
  }
  for (const f of untracked) for (const l of fs.readFileSync(path.join(root, f), 'utf8').split('\n')) { const m = l.match(JAVA_PUBLIC); if (m) added.push({ file: f, name: m[2] || m[3] }); }
  return added.filter((a) => !removed.has(a.name));
}

// One item when a published library's change adds public Java types or methods.
export function javaVisibility(ctx, name, g) {
  const widened = publicJava(ctx.root, ctx.start, g.files.filter((f) => f.endsWith('.java')));
  if (widened.length) ctx.push({ kind: 'visibility', project: name, file: widened.slice(0, 4).map((w) => w.name).join(', ') + (widened.length > 4 ? `, +${widened.length - 4}` : ''), status: 'missing',
    why: `${widened.length} new public Java type(s) or method(s) in a published library (${widened.slice(0, 3).map((w) => w.file).join(', ')}): keep them package-private where they were, and ask the person before any becomes public; a split into folders must not widen visibility` });
}
