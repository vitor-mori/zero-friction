#!/usr/bin/env node
// WorktreeCreate: creates the worktree, copies .worktreeinclude files, assigns a slot and ports, runs install.
// Prints only the worktree path on stdout; everything else goes to stderr.
import fs from 'node:fs';
import path from 'node:path';
import { isMain } from '../lib/args.mjs';
import { readInput } from '../lib/hookio.mjs';
import { loadConfig, gitRoot } from '../lib/config.mjs';
import { git, tryGit, sh } from '../lib/run.mjs';
import { matches } from '../lib/glob.mjs';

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

export function portsFor(slot, base = 6100, per = 10) {
  const start = base + slot * per;
  return { storybook: start, app: start + 1, e2e: start + 2, range: [start, start + per - 1] };
}

function walk(dir, root, outList) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules'].includes(e.name) || (e.name === 'worktrees' && dir.endsWith('.claude'))) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, root, outList); else outList.push(path.relative(root, p).split(path.sep).join('/'));
  }
}

export function includedFiles(root) {
  const f = path.join(root, '.worktreeinclude');
  if (!fs.existsSync(f)) return [];
  const patterns = fs.readFileSync(f, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!patterns.length) return [];
  const all = []; walk(root, root, all);
  return all.filter((rel) => patterns.some((p) => matches(p.replace(/^\//, ''), rel) || rel.startsWith(p.replace(/\/$/, '') + '/')));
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
