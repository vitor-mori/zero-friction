// Lookups over git's worktree list.
import { listWorktreeEntries } from '../worktree-paths.mjs';

// The worktree that has `branch` checked out, wherever it is, or null.
export function worktreeOfBranch(root, branch) {
  return listWorktreeEntries(root).find((e) => e.branch === branch)?.path || null;
}

// The linked worktrees git lists as locked (Claude Code locks the worktree of a running agent or background session).
export function lockedWorktrees(root) {
  return new Set(listWorktreeEntries(root).filter((e) => e.locked).map((e) => e.path));
}
