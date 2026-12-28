// Worktrees whose work already landed in their base (integrated, merged, folded into its commit) and that nothing
// keeps: named once per worktree and session, so the session does not call the work done and leave them on the disk.
import crypto from 'node:crypto';
import path from 'node:path';
import { bumpCounter, readState, writeState } from '../../../scripts/lib/hookio.mjs';
import { PLUGIN_ROOT as PLUGIN } from '../../../scripts/lib/config.mjs';
import { tryGit } from '../../../scripts/lib/run.mjs';
import { finishedWorktrees } from '../../../scripts/lib/worktrees.mjs';
import { linkedWorktreeOf, samePath } from '../../../scripts/lib/worktree-paths.mjs';

export function finishedCheck({ agentId, root, config, key, cwd, stop }) {
  if (agentId) return;
  // Reading every worktree takes a few git calls each, so only when a branch or the worktree list changed since the
  // last stop of this session.
  const refs = crypto.createHash('sha1').update(`${tryGit(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes'], root)}|${tryGit(['worktree', 'list', '--porcelain'], root)}`).digest('hex');
  if (readState('finished-wt-refs', key, '') === refs) return;
  writeState('finished-wt-refs', key, refs);
  let done = [];
  try { done = finishedWorktrees(root, config).filter((w) => !w.marked && bumpCounter('finished-wt', `${key}-${w.path}`) === 1); } catch { return; }
  if (!done.length) return;
  const here = linkedWorktreeOf(cwd);
  const lines = done.slice(0, 8).map((w) => `- ${path.basename(w.path)}${w.branch ? ` (${w.branch})` : ''}: its work is in ${w.landedIn || w.base}${here && samePath(here, w.path) ? '; this session runs in it, so finish marks it and a session start an hour or more later removes it' : ''}`);
  stop(`Worktrees whose work is already in their base are still on the disk (this note shows once per worktree):\n${lines.join('\n')}\n\nRemove each with \`node "${PLUGIN}/scripts/worktree/wt.mjs" finish <name>\` (it checks that nothing would be lost and deletes the local branch), or say in your report in one line why one stays. Then end with one line about it; do not resend your report or repeat a question.`);
}
