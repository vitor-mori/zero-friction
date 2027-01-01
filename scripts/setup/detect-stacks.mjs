#!/usr/bin/env node
// Detects which packs (stacks/*/stack.json) apply to a project. Read-only.
// A pack is a stack pack (a framework or tool the project uses) or, with "kind": "domain", a domain pack
// (accessibility, API design, migrations...) that fits what the project builds; setup offers both, installs neither on its own.
// --not-installed keeps only the packs the project has not installed (no .claude/skills/<pack>/SKILL.md), which is what
// researching uses to suggest a pack the person did not ask about.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';

export const STACKS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../stacks');
// Dependencies, build output, caches and virtual environments of every ecosystem: never the project's own code.
export const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', 'target', '.nx', '.angular', '.dart_tool', '.gradle', '.idea', '.vscode', '.next', '.turbo', '.cache', 'Pods', '.pub-cache', 'vendor',
  '.venv', 'venv', '__pycache__', '.tox', '.mypy_cache', '.pytest_cache', '.ruff_cache', 'site-packages', '.terraform', '.svelte-kit', '.nuxt', '.output', '.vercel', '.netlify', '.yarn', '.pnpm-store', '.parcel-cache', '.expo',
  'bin', 'obj', 'storybook-static', 'DerivedData', '.build', '.stack-work', '_build', '.serverless', '.aws-sam']);
// In a git listing the ignore rules already drop build output; only folders teams commit by habit stay out.
const SKIP_TRACKED = new Set(['node_modules', 'vendor', 'Pods', '.pub-cache', 'site-packages', '.yarn']);
const MAX_FILES = 50000;
const MAX_READ = 512 * 1024;

export function loadPacks(dir = STACKS_DIR) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, 'stack.json')))
    .map((d) => ({ dir: path.join(dir, d.name), ...JSON.parse(fs.readFileSync(path.join(dir, d.name, 'stack.json'), 'utf8')) }))
    .sort((a, b) => a.skill.localeCompare(b.skill));
}

// Whether root is the top of a git work tree (a worktree's .git file counts).
export function gitTop(root) {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) return null;
  const top = r.stdout.trim();
  try { return fs.realpathSync(top) === fs.realpathSync(root) ? top : null; } catch { return null; }
}

// Relative paths of the project's files. In a git checkout: what git tracks plus untracked files it does not ignore,
// so virtual environments, caches and build output in .gitignore never count. Elsewhere, a walk that skips SKIP.
// Root files come first, so a cut at MAX_FILES still keeps the root manifests. `maxDepth` 0 reads the root only.
export function listFiles(root, { maxDepth = Infinity, git = true } = {}) {
  if (git && maxDepth === Infinity && gitTop(root)) {
    const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (r.status === 0) {
      const all = [...new Set(r.stdout.split('\0').filter((f) => f && !f.endsWith('/')))]
        .filter((f) => !f.startsWith('.claude/worktrees/') && !f.split('/').slice(0, -1).some((seg) => SKIP_TRACKED.has(seg)));
      const top = all.filter((f) => !f.includes('/'));
      return [...top, ...all.filter((f) => f.includes('/'))].slice(0, MAX_FILES);
    }
  }
  const out = [];
  const walk = (rel, depth) => {
    if (out.length >= MAX_FILES) return;
    let entries;
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    // Files of a folder before its subfolders, so the root's manifests are read first.
    entries.sort((a, b) => Number(a.isDirectory()) - Number(b.isDirectory()));
    for (const e of entries) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        // A folder with a .git file is another checkout (a worktree kept inside the repository by worktree.dir).
        if (depth >= maxDepth || SKIP.has(e.name) || p === '.claude/worktrees' || fs.existsSync(path.join(root, p, '.git'))) continue;
        walk(p, depth + 1);
      } else if (e.isFile()) out.push(p);
      if (out.length >= MAX_FILES) return;
    }
  };
  walk('', 0);
  return out;
}
export { MAX_FILES };

function packageDeps(root, files) {
  const deps = new Map();
  for (const f of files.filter((x) => x === 'package.json' || x.endsWith('/package.json'))) {
    let pkg;
    try { pkg = JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')); } catch { continue; }
    for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const name of Object.keys(pkg[k] || {})) if (!deps.has(name)) deps.set(name, f);
    }
  }
  return deps;
}

function read(root, f) {
  try {
    const p = path.join(root, f);
    if (fs.statSync(p).size > MAX_READ) return '';
    return fs.readFileSync(p, 'utf8');
  } catch { return ''; }
}

export function detectStacks(root, { packs = loadPacks() } = {}) {
  const files = listFiles(root);
  const deps = packageDeps(root, files);
  const found = [];
  for (const pack of packs) {
    const d = pack.detect || {};
    const signals = [];
    for (const g of d.files || []) {
      const hit = files.find((f) => matches(g, f));
      if (hit) signals.push(`file ${hit}`);
    }
    for (const name of d.packageDeps || []) if (deps.has(name)) signals.push(`dependency ${name} in ${deps.get(name)}`);
    for (const rule of d.contains || []) {
      const rx = new RegExp(rule.pattern, 'm');
      const hit = files.filter((f) => matches(rule.files, f)).find((f) => rx.test(read(root, f)));
      if (hit) signals.push(`${hit} matches /${rule.pattern}/`);
    }
    if (signals.length) {
      found.push({
        skill: pack.skill, label: pack.label, kind: pack.kind || 'stack', signals, globs: pack.globs || [], mcp: pack.mcp || null,
        suggest: pack.suggest || null, installed: fs.existsSync(path.join(root, '.claude', 'skills', pack.skill, 'SKILL.md')),
      });
    }
  }
  return { root, scanned: files.length, truncated: files.length >= MAX_FILES, stacks: found };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json', 'not-installed']);
  const result = detectStacks(path.resolve(flags.root || findProjectRoot()), { packs: loadPacks(flags.stacks || STACKS_DIR) });
  if (flags['not-installed']) result.stacks = result.stacks.filter((s) => !s.installed);
  if (flags.kind) result.stacks = result.stacks.filter((s) => s.kind === flags.kind);
  if (flags.json) console.log(JSON.stringify(result, null, 2));
  else if (!result.stacks.length) console.log(flags['not-installed'] ? 'Every pack that matches this project is installed.' : 'No stack pack matches this project.');
  else for (const s of result.stacks) console.log(`${s.skill} [${s.kind}${s.installed ? ', installed' : ''}] (${s.label}): ${s.signals.slice(0, 3).join('; ')}${s.signals.length > 3 ? `; +${s.signals.length - 3} more` : ''}`);
}
