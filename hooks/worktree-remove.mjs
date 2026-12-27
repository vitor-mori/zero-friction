#!/usr/bin/env node
// WorktreeRemove: Claude Code calls it for worktrees that worktree-create.mjs made; without it they are never removed.
// Removes the worktree when it has no uncommitted changes. Its branch is deleted only when it has no commits
// of its own (git branch -d refuses otherwise), so finished block work is never lost. Session start also sweeps
// leftovers, because Claude Code does not always call this hook.
import fs from 'node:fs';
import { readInput } from '../scripts/lib/hookio.mjs';
import { removeWorktree } from '../scripts/lib/worktrees.mjs';

const input = readInput();
const wt = input.worktree_path;
if (!wt || !fs.existsSync(wt)) process.exit(0);
try {
  const r = removeWorktree(wt);
  if (r.reason) process.stderr.write(`zero-friction: ${r.reason}\n`);
  process.exit(r.removed ? 0 : 1);
} catch (e) {
  // An error (git missing, a locked file on Windows) keeps the worktree and says why, as worktree-create.mjs does.
  process.stderr.write(`zero-friction: ${e.message}\n`);
  process.exit(1);
}
