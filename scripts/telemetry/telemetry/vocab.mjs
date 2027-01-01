// The words a report may keep: every word in the plugin's own scripts, hooks and workflows, plus the words Node and
// git use in their errors. Any other word in a failure becomes <w>, so a client's or product's name never leaves the
// machine even when nothing else marks it. The list of the plugin's files comes along, so a path is kept only when it
// is one of them. Built once per plugin version and kept in the telemetry folder.
import fs from 'node:fs';
import path from 'node:path';

// Words of Node's and git's error messages that a crash or a failed call carries.
export const RUNTIME_WORDS = `error typeerror rangeerror syntaxerror referenceerror evalerror urierror aggregateerror cannot read properties
of undefined null reading setting not a function is defined unexpected token end json input at position in expected
module find found no such file or directory permission denied operation permitted exists already enoent eacces eperm
eexist enotdir eisdir enotempty emfile ebusy etimedout econnrefused econnreset enotfound spawn err command failed exit
code signal killed timed out timeout invalid argument value type must be string number object array received an
instance with maximum call stack size exceeded assignment to constant variable iterable the fatal repository branch
remote ref does exist detached head nothing commit working tree clean unknown option usage missing required pass one
could unable open write parse`.split(/\s+/).filter(Boolean);

export const SOURCE_DIRS = ['scripts', 'hooks', 'workflows'];

function walk(dir, root, out) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, root, out);
    else if (/\.(mjs|js|cjs|md|json)$/.test(e.name)) out.push(path.relative(root, p).replace(/\\/g, '/'));
  }
}

export function buildVocabulary(root) {
  const files = [];
  for (const d of SOURCE_DIRS) walk(path.join(root, d), root, files);
  const words = new Set(RUNTIME_WORDS);
  for (const f of files) {
    let text = '';
    try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
    for (const w of text.match(/[A-Za-z][a-z]+|[A-Z]{2,}(?![a-z])/g) || []) if (w.length <= 24) words.add(w.toLowerCase());
  }
  return { words: [...words].sort(), files: files.filter((f) => /\.(mjs|js|cjs)$/.test(f)).sort() };
}

const cache = new Map();
// { words: Set, files: Set }, cached in memory and, when `dir` is given, on disk per `version`.
export function pluginVocabulary(root, { dir, version = '0' } = {}) {
  const key = `${root}|${version}`;
  if (cache.has(key)) return cache.get(key);
  let raw = null;
  const file = dir ? path.join(dir, `vocab-${String(version).replace(/[^\w.-]/g, '_')}.json`) : null;
  if (file) { try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {} }
  if (!raw) {
    raw = buildVocabulary(root);
    if (file) { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(raw)); } catch {} }
  }
  const v = toVocabulary(raw);
  cache.set(key, v);
  return v;
}

export const toVocabulary = (raw) => ({ words: new Set(raw.words || []), files: new Set(raw.files || []) });
