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

// The tree hash, or null when git cannot write it (an unmerged index, no repository).
export function workingTree(root) {
  const index = tryGit(['rev-parse', '--path-format=absolute', '--git-path', 'index'], root);
  if (!index) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-index-'));
  const copy = path.join(dir, 'index');
  try {
    if (fs.existsSync(index)) fs.copyFileSync(index, copy);
    const env = { ...process.env, GIT_INDEX_FILE: copy };
    const opts = { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 };
    if (spawnSync('git', ['add', '-A', '--', ':/', ...KEEP], opts).status !== 0) return null;
    const w = spawnSync('git', ['write-tree'], opts);
    return w.status === 0 ? w.stdout.trim() : null;
  } catch { return null; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// A commit object for a tree, not on any branch, so `nx affected` can compare two trees that no commit holds (the
// pass of an amended commit). Null when git cannot write it.
export function commitFor(root, tree, parent = null) {
  const id = { GIT_AUTHOR_NAME: 'zero-friction', GIT_AUTHOR_EMAIL: 'zero-friction@localhost', GIT_COMMITTER_NAME: 'zero-friction', GIT_COMMITTER_EMAIL: 'zero-friction@localhost' };
  const r = spawnSync('git', ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', 'zero-friction: full-check tree'], { cwd: root, env: { ...process.env, ...id }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return r.status === 0 ? r.stdout.trim() : null;
}
