// The per-folder plugin installs of the repository's worktrees, kept in step with the main checkout's.
import { alignInstalls, dropStaleInstalls, dropMisspelledInstalls } from '../plugin-scope.mjs';
import { linkedWorktrees, worktreeDirs, mainCheckoutRoot } from '../worktree-paths.mjs';

// Keeps the per-folder plugin installs of the repository's worktrees in step with the main checkout's: each
// worktree's record gets the main checkout's version (an update made there, or one the CLI skipped in the worktree),
// and records of worktrees that are gone, or spelled in another letter case than the disk, are dropped. Settings files
// are never touched. Edits only Claude Code's install record; sessions open in a
// worktree load the new version when they restart. Returns { aligned: [...], dropped: [...] }.
export function syncWorktreePlugins(root, config = {}, opts = {}) {
  if (config.worktree?.plugins === false) return { aligned: [], dropped: [] };
  const main = mainCheckoutRoot(root);
  const wts = linkedWorktrees(main);
  const misspelled = dropMisspelledInstalls([main, ...wts], opts);
  return { aligned: alignInstalls(main, wts, opts), dropped: [...misspelled, ...dropStaleInstalls(worktreeDirs(main, config), opts)] };
}
