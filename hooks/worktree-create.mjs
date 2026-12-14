#!/usr/bin/env node
// WorktreeCreate: creates the worktree, copies .worktreeinclude files, assigns a slot and ports, runs install.
// Prints only the worktree path on stdout; everything else goes to stderr.
import fs from 'node:fs';
import path from 'node:path';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput } from '../scripts/lib/hookio.mjs';
import { loadConfig, gitRoot } from '../scripts/lib/config.mjs';
import { git, tryGit, sh } from '../scripts/lib/run.mjs';
import { matches } from '../scripts/lib/glob.mjs';
import { portsFor } from '../scripts/lib/worktrees.mjs';

export { portsFor };

export function nextSlot(worktreesDir) {
  const used = new Set();
  if (fs.existsSync(worktreesDir)) {
    for (const d of fs.readdirSync(worktreesDir)) {
      try { used.add(JSON.parse(fs.readFileSync(path.join(worktreesDir, d, '.zf-slot'), 'utf8')).slot); } catch {}
    }
  }
  let s = 1;
  while (used.has(s)) s++;
  return s;
}

function walk(dir, root, outList) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules'].includes(e.name) || (e.name === 'worktrees' && dir.endsWith('.claude'))) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, root, outList); else outList.push(path.relative(root, p).split(path.sep).join('/'));
  }
}

// Files git ignores (the only ones a new worktree lacks), listed by git itself so large ignored folders cost no
// JavaScript walk. node_modules and other worktrees are left out. Falls back to a walk when git cannot list them.
function ignoredFiles(root) {
  const out = tryGit(['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', '.', ':(exclude,glob)**/node_modules/**', ':(exclude).claude/worktrees'], root);
  if (out == null) { const all = []; walk(root, root, all); return all; }
  return out.split('\0').filter(Boolean);
}

// The files named in .worktreeinclude (gitignore-style patterns) that git ignores, as Claude Code's own
// worktrees copy them: a tracked file is already in the worktree, an untracked one that is not ignored is not copied.
export function includedFiles(root) {
  const f = path.join(root, '.worktreeinclude');
  if (!fs.existsSync(f)) return [];
  const patterns = fs.readFileSync(f, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!patterns.length) return [];
  const hit = (rel, p) => {
    const anchored = p.startsWith('/'); const q = p.replace(/^\//, '').replace(/\/$/, '');
    if (rel === q || rel.startsWith(q + '/')) return true;
    if (matches(q, rel)) return true;
    return !anchored && !q.includes('/') && (matches(`**/${q}`, rel) || rel.split('/').slice(0, -1).includes(q));
  };
  return ignoredFiles(root).filter((rel) => patterns.some((p) => hit(rel, p)));
}

export function createWorktree(name, cwd) {
  if (!/^[\w.-]+$/.test(name)) throw new Error(`Invalid worktree name: ${name}`);
  const root = gitRoot(cwd);
  if (!root) throw new Error(`Not a git repository: ${cwd}`);
  const { config } = loadConfig(root);
  const dir = path.join(root, '.claude', 'worktrees');
  const wt = path.join(dir, name);
  if (fs.existsSync(path.join(wt, '.git'))) return wt;
  fs.mkdirSync(dir, { recursive: true });
  const branch = `worktree-${name}`;
  const exists = tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], root);
  if (exists) git(['worktree', 'add', wt, branch], root);
  else git(['worktree', 'add', '-b', branch, wt, 'HEAD'], root);

  for (const rel of includedFiles(root)) {
    const dest = path.join(wt, rel);
    if (fs.existsSync(dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, rel), dest);
  }
  const slot = nextSlot(dir);
  const ports = portsFor(slot, config.worktree?.portBase, config.worktree?.portsPerSlot);
  fs.writeFileSync(path.join(wt, '.zf-slot'), JSON.stringify({ slot, ports }, null, 2) + '\n');
  const common = path.resolve(root, git(['rev-parse', '--git-common-dir'], root));
  const exclude = path.join(common, 'info', 'exclude');
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  const cur = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
  if (!cur.split('\n').includes('.zf-slot')) fs.appendFileSync(exclude, `${cur && !cur.endsWith('\n') ? '\n' : ''}.zf-slot\n`);
  if (config.worktree?.install) {
    const r = sh(config.worktree.install, wt, 600000);
    process.stderr.write(r.output);
    if (!r.ok) process.stderr.write(`zero-friction: install failed in ${wt}; the worktree exists but dependencies may be missing.\n`);
  }
  return wt;
}

if (isMain(import.meta.url)) {
  // Hook mode reads JSON on stdin; CLI mode (used by workflow agents) takes --name.
  const cli = process.argv.indexOf('--name');
  const input = cli > 0 ? { name: process.argv[cli + 1], cwd: process.cwd() } : readInput();
  try {
    const wt = createWorktree(input.name || input.worktree_name || `wt-${process.pid}`, input.cwd || process.cwd());
    process.stdout.write(wt + '\n');
  } catch (e) {
    process.stderr.write(`zero-friction: ${e.message}\n`);
    process.exit(1);
  }
}
