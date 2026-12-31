// The tree a full-check pass stands for when the working tree is not committed yet: what git would commit if every
// change were staged (`git add -A` on a copy of the index, so the real index is never touched), the plugin's own
// folder and the worktree slot file left as the index has them. A session that ran the full check on staged changes
// was told to commit and run it again; with the pass recorded for this tree, the commit made from those changes (an
// amend too) already has it, and nothing runs twice.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tryGit } from '../../lib/run.mjs';

const KEEP = [':(exclude).zero-friction/', ':(exclude).zf-slot'];

// Why the last workingTree call returned null, in git's words (empty when it did not), for the report: a session
// once had every change staged, was told to stage them and run the whole check again, and could not tell why.
let lastError = '';
export function treeError() { return lastError; }

// True when some change is not staged yet (an unstaged edit, an untracked file), outside the paths kept as the index
// has them: with none, the staged index already is the tree and no `git add` is needed.
export function unstaged(root) {
  const out = tryGit(['status', '--porcelain=v2', '-z', '--untracked-files=all', '--', ':/', ...KEEP], root);
  if (out === null) return true;
  const entries = out.split('\0');
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.startsWith('? ') || e.startsWith('u ')) return true;
    if ((e.startsWith('1 ') || e.startsWith('2 ')) && e[3] !== '.') return true;
    if (e.startsWith('2 ')) i++; // its original path follows
  }
  return false;
}

// The tree hash, or null when git cannot write it (an unmerged index, no repository); treeError() says why.
export function workingTree(root) {
  lastError = '';
  const index = tryGit(['rev-parse', '--path-format=absolute', '--git-path', 'index'], root);
  if (!index) { lastError = 'not a git repository'; return null; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-index-'));
  const copy = path.join(dir, 'index');
  try {
    if (fs.existsSync(index)) fs.copyFileSync(index, copy);
    const env = { ...process.env, GIT_INDEX_FILE: copy };
    const opts = { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 };
    if (unstaged(root)) {
      const add = spawnSync('git', ['add', '-A', '--', ':/', ...KEEP], opts);
      if (add.status !== 0) { lastError = `git add: ${String(add.stderr || add.error?.message || `exit ${add.status}`).trim().split('\n').slice(0, 3).join(' ')}`; return null; }
    }
    const w = spawnSync('git', ['write-tree'], opts);
    if (w.status !== 0) { lastError = `git write-tree: ${String(w.stderr || w.error?.message || `exit ${w.status}`).trim().split('\n').slice(0, 3).join(' ')}`; return null; }
    return w.stdout.trim();
  } catch (e) { lastError = e.message; return null; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// A commit object for a tree, not on any branch, so `nx affected` can compare two trees that no commit holds (the
// pass of an amended commit). Null when git cannot write it.
export function commitFor(root, tree, parent = null) {
  const id = { GIT_AUTHOR_NAME: 'zero-friction', GIT_AUTHOR_EMAIL: 'zero-friction@localhost', GIT_COMMITTER_NAME: 'zero-friction', GIT_COMMITTER_EMAIL: 'zero-friction@localhost' };
  const r = spawnSync('git', ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', 'zero-friction: full-check tree'], { cwd: root, env: { ...process.env, ...id }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return r.status === 0 ? r.stdout.trim() : null;
}
