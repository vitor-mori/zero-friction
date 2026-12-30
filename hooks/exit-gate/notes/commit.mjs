// An implementer that returns with its block not committed leaves the blocks that depend on it with no base (they
// start from its branch's commits): a session once copied patches between worktrees by hand. Once the checks pass,
// its stop is asked once to commit. A brief can forbid the commit, or the permissions deny it (a delivery staged with
// no commit): then the block hands its work over staged and says so. Work that is all staged is that hand-over and is
// let through, and the note never repeats, so an agent that cannot commit does not loop on it.
import { agentName, bumpCounter } from '../../../scripts/lib/hookio.mjs';
import { tryGit } from '../../../scripts/lib/run.mjs';
import { linkedWorktreeOf } from '../../../scripts/lib/worktree-paths.mjs';

export function commitCheck({ input, agentId, root, key, stop }) {
  if (!agentId || agentName(input) !== 'implementer' || !linkedWorktreeOf(root)) return;
  const lines = (tryGit(['status', '--porcelain'], root) ?? '').split('\n').filter(Boolean).filter((l) => !/^[ MADRCUT?!]{1,2}\s+(\.zero-friction\/|\.zf-slot$)/.test(l));
  if (!lines.length) return;
  // Staged in full: the index holds every change, nothing is left in the work tree (git's second column is blank).
  const unstaged = (tryGit(['diff', '--name-only'], root) ?? '').split('\n').filter((f) => f && !f.startsWith('.zero-friction/') && f !== '.zf-slot');
  const untracked = lines.some((l) => l.trimStart().startsWith('??'));
  if (!unstaged.length && !untracked) return;
  if (bumpCounter('block-commit', key) > 1) return;
  stop(`Your block's work is not committed (${lines.slice(0, 5).map((l) => l.replace(/^[ MADRCUT?!]{1,2}\s+/, '')).join(', ')}${lines.length > 5 ? ', …' : ''}). Blocks that depend on yours start from your branch's commits, so commit it on your worktree's branch, in the project's convention (writing-commit-messages). If your task says not to commit, or the commit is denied, do not try again: stage the block's files instead (git add), or, if that is denied too, leave them as they are, and say in your report where the work is (staged in your worktree, its path).`, { closing: 'This note shows once; then return your report.' });
}
