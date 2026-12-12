#!/usr/bin/env node
// WorktreeRemove: Claude Code calls it for worktrees that worktree-create.mjs made; without it they are never removed.
// Removes the worktree when it has no uncommitted changes. Its branch is deleted only when it has no commits
// of its own (git branch -d refuses otherwise), so finished block work is never lost.
import fs from 'node:fs';
import path from 'node:path';
import { readInput } from '../lib/hookio.mjs';
import { tryGit } from '../lib/run.mjs';

const input = readInput();
const wt = input.worktree_path;
if (!wt || !fs.existsSync(wt)) process.exit(0);

const status = tryGit(['status', '--porcelain'], wt);
if (status === null) { process.stderr.write(`zero-friction: ${wt} is not a git worktree; left as is.\n`); process.exit(1); }
if (status) {
  process.stderr.write(`zero-friction: kept ${wt}: it has uncommitted changes. Commit or discard them, then run git worktree remove.\n`);
  process.exit(1);
}

const branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], wt);
const common = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], wt);
const main = common ? path.dirname(path.resolve(common)) : path.resolve(wt, '..', '..', '..');
if (tryGit(['worktree', 'remove', '--force', wt], main) === null) {
  process.stderr.write(`zero-friction: git worktree remove failed for ${wt}.\n`);
  process.exit(1);
}
if (branch && branch !== 'HEAD' && tryGit(['branch', '-d', branch], main) === null) {
  process.stderr.write(`zero-friction: kept branch ${branch}: it has commits that are not merged yet.\n`);
}
process.exit(0);
