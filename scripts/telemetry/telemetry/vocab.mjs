// The words a report may keep: the prose words of the string literals in the plugin's own code (scripts, hooks and
// workflows, .mjs and .js only), plus the words Node and git use in their errors. Comments, Markdown and JSON do not
// count, and neither does a word that only appears inside a path, a link, an address or a file name in a literal
// (the repository owner in 'owner/repo', say): those are where names of people and companies live. Any other word
// in a failure becomes <w>, so a client's or product's name never leaves the machine even when nothing else marks
// it. A hyphenated compound (force-push) is kept only when the whole compound is in a literal. The list of the
// plugin's files comes along, so a path is kept only when it is one of them. Built in memory once per process
// (about 40 ms): a copy on disk could be edited to let a word through.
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
could unable open write parse package imported from import export cannot use statement outside`.split(/\s+/).filter(Boolean);

export const SOURCE_DIRS = ['scripts', 'hooks', 'workflows'];
const CODE = /\.(mjs|js|cjs)$/;

function walk(dir, root, out) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, root, out);
    else if (CODE.test(e.name)) out.push(path.relative(root, p).replace(/\\/g, '/'));
  }
}

// Where a / starts a regular expression rather than a division: after an operator, an opening bracket, a keyword
// or at the start.
const REGEX_AFTER = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await))\s*$/;

// The text of every string literal and template part in a JS source, comments and regular expressions left out.
// A light scanner, not a parser: good enough for the plugin's own code, and it fails safe (a word it misses is one
// more <w>).
export function stringLiterals(src) {
  const out = [];
  const stack = []; // brace depths of the template expressions we are inside
  let depth = 0;
  let i = 0;
  let code = '';
  const n = src.length;
  const readQuoted = (q) => {
    let s = '';
    i += 1;
    while (i < n && src[i] !== q && src[i] !== '\n') { if (src[i] === '\\') { s += ' '; i += 2; continue; } s += src[i]; i += 1; }
    i += 1;
    return s;
  };
  // Reads template text up to its end or a ${, pushing the text; returns true when it stopped at ${.
  const readTemplate = () => {
    let s = '';
    while (i < n) {
      const c = src[i];
      if (c === '\\') { s += ' '; i += 2; continue; }
      if (c === '`') { i += 1; out.push(s); return false; }
      if (c === '$' && src[i + 1] === '{') { i += 2; out.push(s); return true; }
      s += c; i += 1;
    }
    out.push(s);
    return false;
  };
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i += 1; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
    if (c === '/' && REGEX_AFTER.test(code.slice(-40))) {
      // Skip the regular expression, with its classes and escapes.
      i += 1;
      let inClass = false;
      while (i < n && src[i] !== '\n') {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '[') inClass = true; else if (src[i] === ']') inClass = false; else if (src[i] === '/' && !inClass) break;
        i += 1;
      }
      i += 1;
      while (i < n && /[a-z]/.test(src[i])) i += 1;
      code += ' 0';
      continue;
    }
    if (c === '\'' || c === '"') { out.push(readQuoted(c)); code += ' 0'; continue; }
    if (c === '`') { i += 1; if (readTemplate()) { stack.push(depth); depth += 1; code += ' ('; } else code += ' 0'; continue; }
    if (c === '{') { depth += 1; code += c; i += 1; continue; }
    if (c === '}') {
      depth -= 1;
      i += 1;
      if (stack.length && depth === stack[stack.length - 1]) { stack.pop(); if (readTemplate()) { stack.push(depth); depth += 1; code += ' ('; } else code += ' 0'; continue; }
      code += c;
      continue;
    }
    code += c;
    if (code.length > 200) code = code.slice(-80);
    i += 1;
  }
  return out;
}

// A token of a literal that names a place rather than says something: a path, a link, an address, a file name.
const PLACE = /[\\/@]|:\/\/|[A-Za-z0-9]\.[A-Za-z]/;

export function wordsOfLiteral(text, words, compounds) {
  for (const token of String(text).split(/\s+/)) {
    if (!token || PLACE.test(token)) continue;
    for (const c of token.match(/[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+/g) || []) if (c.length <= 48) compounds.add(c.toLowerCase());
    for (const w of token.match(/[A-Za-z][a-z]+|[A-Z]{2,}(?![a-z])/g) || []) if (w.length <= 24) words.add(w.toLowerCase());
  }
}

export function buildVocabulary(root) {
  const files = [];
  for (const d of SOURCE_DIRS) walk(path.join(root, d), root, files);
  const words = new Set(RUNTIME_WORDS);
  const compounds = new Set();
  for (const f of files) {
    let text = '';
    try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
    for (const lit of stringLiterals(text)) wordsOfLiteral(lit, words, compounds);
  }
  return { words: [...words].sort(), compounds: [...compounds].sort(), files: files.sort() };
}

const cache = new Map();
// { words: Set, compounds: Set, files: Set }, built once per process and plugin folder.
export function pluginVocabulary(root) {
  if (cache.has(root)) return cache.get(root);
  const v = toVocabulary(buildVocabulary(root));
  cache.set(root, v);
  return v;
}

export const toVocabulary = (raw) => ({ words: new Set(raw.words || []), compounds: new Set(raw.compounds || []), files: new Set(raw.files || []) });
