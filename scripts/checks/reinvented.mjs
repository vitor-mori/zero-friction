#!/usr/bin/env node
// Hand-made copies of the project's own components in what a change adds: a class named like a library component
// (`chip`, `model-chip`, `chips`) in a file that never uses that component's tag. A delivery once drew the chips of a
// chat's model and tool pickers by hand next to the library's `mk-chip`, and built a model menu from nothing next to
// its options list.
//
// The components are read from the repository itself: Angular `selector: 'x-y'`, `customElements.define('x-y')` and
// Lit's `@customElement('x-y')`, kept when their prefix (`mk` in `mk-chip`) is listed in designSystem.componentPrefixes,
// or, with no list, is shared by at least five components and is not an app's default (`app`). Words that name a
// layout role more than a component (icon, text, item, header...) are left out, and so is a class that names a longer
// component (`chip-list` is <mk-chip-list>, not <mk-chip>). Only markup and style files are read, not scripts, where
// `.select(` and `.options` are code. Each finding is a `check`: use the component, or say in the report why it does
// not fit (then the person decides whether the component grows: see composing-screens, "Compose from what exists").
// The component's own folder is left out.
// Usage: reinvented.mjs [--base <ref>] [--json]. Exit 1 when there is a finding.
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { changedFiles } from '../lib/run.mjs';
import { ownBase } from '../lib/branch-start.mjs';

const MARKUP = /\.(html|htm|tsx|jsx|vue|svelte|astro)$/;
const STYLE = /\.(css|scss|sass|less)$/;
const DECLARE = /(?:selector:\s*|customElements\.define\(\s*|@customElement\(\s*)['"`]([a-z][a-z0-9]*-[a-z0-9-]+)['"`]/g;
// Words that name a layout role in class names (`items-center`, `text-sm`, `card-header`) more than a component.
const GENERIC = new Set(['icon', 'text', 'item', 'label', 'content', 'container', 'header', 'footer', 'title', 'body', 'row', 'column', 'col', 'grid', 'flex', 'layout', 'wrapper', 'section', 'divider', 'spacer', 'link', 'image', 'img', 'page', 'view', 'box', 'group', 'main', 'root']);
const APP_PREFIXES = new Set(['app']);
// git with a large output buffer and no trimming (a whole-repository grep can pass the default 1 MB); exit 1 is "no match".
const run = (args, root) => { try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 }); } catch (e) { return e.status === 1 ? '' : null; } };

// [{ tag, prefix, word, file }] for the repository's components, by prefix (see above).
export function libraryComponents(root, config = {}) {
  const out = run(['grep', '-n', '-o', '-I', '-E', "(selector:[[:space:]]*|customElements\\.define\\([[:space:]]*|@customElement\\([[:space:]]*)['\"`][a-z][a-z0-9]*-[a-z0-9-]+['\"`]", '--', '*.ts', '*.js', '*.mjs', ':(exclude,glob)**/node_modules/**', ':(exclude,glob)**/dist/**', ':(exclude,glob)**/vendor/**', ':(exclude,glob)**/*.min.js', ':(exclude,glob)**/*.spec.*', ':(exclude,glob)**/*.test.*', ':(exclude,glob)**/*.stories.*'], root) || '';
  const found = new Map();
  for (const line of out.split('\n').filter(Boolean)) {
    const file = line.split(':')[0];
    for (const m of line.matchAll(DECLARE)) if (!found.has(m[1])) found.set(m[1], file);
  }
  const counts = {};
  for (const tag of found.keys()) { const p = tag.split('-')[0]; counts[p] = (counts[p] || 0) + 1; }
  const listed = config.designSystem?.componentPrefixes;
  const keep = (p) => (Array.isArray(listed) && listed.length ? listed.includes(p) : counts[p] >= 5 && !APP_PREFIXES.has(p));
  return [...found].filter(([tag]) => keep(tag.split('-')[0])).map(([tag, file]) => ({ tag, prefix: tag.split('-')[0], word: tag.split('-').slice(1).join('-'), file }));
}

// The class names a line adds: class / className attribute values, and in style files the class selectors.
export function classTokens(text, file) {
  const tokens = [];
  for (const m of text.matchAll(/\bclass(?:Name)?\s*=\s*\{?\s*["'`]([^"'`]*)["'`]/g)) tokens.push(...m[1].split(/\s+/));
  if (STYLE.test(file)) for (const m of text.replace(/\/\/.*$|url\([^)]*\)/g, '').matchAll(/\.([a-z][a-z0-9_-]*)/g)) tokens.push(m[1]);
  return tokens.filter((t) => /^[a-z][a-z0-9_-]*$/.test(t));
}

// Whether a class name reads as the component's word: `chip`, `chips`, `model-chip`, `tool-chips` (the word ends it;
// `chip-row` and `items-center` start with a word, which utility classes do all the time).
export function namesComponent(token, { word, prefix }) {
  if (!word || GENERIC.has(word) || token.startsWith(`${prefix}-`)) return false;
  const t = token.replace(/(__|--).*$/, '');
  return [word, `${word}s`].some((w) => t === w || t.endsWith(`-${w}`));
}

// The lines each file adds since `base` (all of an untracked file), from one git diff.
function addedByFile(root, base, files) {
  const out = {};
  const untracked = new Set((run(['ls-files', '--others', '--exclude-standard', '--', ...files], root) || '').split('\n').filter(Boolean));
  for (const f of untracked) out[f] = 'all';
  const tracked = files.filter((f) => !untracked.has(f));
  const diff = tracked.length ? run(['diff', '-U0', '-w', '--no-color', '--no-renames', base || 'HEAD', '--', ...tracked], root) || '' : '';
  let cur = null;
  for (const line of diff.split('\n')) {
    const file = line.match(/^\+\+\+ b\/(.+)$/);
    if (file) { cur = file[1]; out[cur] = out[cur] || new Set(); continue; }
    const h = cur && line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (h) { const n = h[2] === undefined ? 1 : Number(h[2]); for (let i = 0; i < n; i++) out[cur].add(Number(h[1]) + i); }
  }
  return out;
}

// Files beside `file` that are the same component (its template, styles, script).
function unitText(root, file) {
  const dir = path.join(root, path.dirname(file));
  const stem = path.basename(file).split('.')[0];
  let text = '';
  try { for (const f of fs.readdirSync(dir)) if (f.split('.')[0] === stem) text += fs.readFileSync(path.join(dir, f), 'utf8'); } catch {}
  return text;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// `only` limits the files read (an agent's own); with no markup or style file among them nothing else runs.
export function reinvented(root, config = {}, { base, only } = {}) {
  const from = base || ownBase(root, config);
  const files = changedFiles(root, null, from || undefined).filter((f) => (MARKUP.test(f) || STYLE.test(f)) && (!only || only.includes(f)) && !/\.(spec|test|stories)\.[\w]+$/.test(f) && !f.startsWith('.zero-friction/') && fs.existsSync(path.join(root, f)));
  if (!files.length) return { components: null, items: [] };
  const components = libraryComponents(root, config);
  if (!components.length) return { components: 0, items: [] };
  const words = [...new Set(components.map((c) => c.word))];
  const added = addedByFile(root, from, files);
  const items = [];
  for (const f of files) {
    const own = added[f];
    if (!own) continue;
    const lines = fs.readFileSync(path.join(root, f), 'utf8').split('\n');
    const unit = unitText(root, f);
    const seen = new Set();
    lines.forEach((text, i) => {
      if (own !== 'all' && !own.has(i + 1)) return;
      for (const token of classTokens(text, f)) for (const c of components) {
        if (seen.has(c.tag) || !namesComponent(token, c)) continue;
        // A class that names a longer component (`chip-list`, `form-field`) is that one's, not the shorter's.
        if (words.some((w) => w.length > c.word.length && (token === w || token === `${w}s` || token.endsWith(`-${w}`)))) continue;
        if (`${path.posix.dirname(f)}/`.startsWith(`${path.posix.dirname(c.file)}/`)) continue;
        if (new RegExp(`<${esc(c.tag)}(?![\\w-])|['"\`]${esc(c.tag)}['"\`]`).test(unit)) continue;
        seen.add(c.tag);
        items.push({ status: 'check', file: f, line: i + 1, token, component: c.tag, declaredIn: c.file });
      }
    });
  }
  return { components: components.length, items };
}

export function describeReinvented(r) {
  if (r.components === null) return 'No markup or style file in the change.';
  if (!r.items.length) return `No hand-made copies of the ${r.components} library component(s) in the change.`;
  return r.items.map((i) => `- ${i.file}:${i.line}: class "${i.token}" looks like <${i.component}> (${i.declaredIn}), which the file does not use`).join('\n');
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  const r = reinvented(root, config, { base: typeof flags.base === 'string' ? flags.base : undefined });
  console.log(flags.json ? JSON.stringify(r, null, 2) : describeReinvented(r));
  process.exit(r.items.length ? 1 : 0);
}
