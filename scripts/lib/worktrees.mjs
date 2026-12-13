// Removing the worktrees that worktree-create.mjs made. Used by the WorktreeRemove hook and, because Claude Code
// does not always call that hook (for example in non-interactive runs), by session start for leftovers.
import fs from 'node:fs';
import path from 'node:path';
import { tryGit } from './run.mjs';
import { pullBlocksFromWorktrees } from './delivery.mjs';

// Ports for a worktree slot: Storybook, app and e2e, in a block of `per` ports from `base`.
export function portsFor(slot, base = 6100, per = 10) {
  const start = base + slot * per;
  return { storybook: start, app: start + 1, e2e: start + 2, range: [start, start + per - 1] };
}

// Removes a worktree with no uncommitted changes; deletes its branch only when that has no unmerged commits.
export function removeWorktree(wt) {
  const status = tryGit(['status', '--porcelain'], wt);
  if (status === null) return { removed: false, reason: `${wt} is not a git worktree; left as is.` };
  if (status) return { removed: false, reason: `kept ${wt}: it has uncommitted changes. Commit or discard them, then run git worktree remove.` };
  const branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], wt);
  const common = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], wt);
  const main = common ? path.dirname(path.resolve(common)) : path.resolve(wt, '..', '..', '..');
  // Block files are gitignored, so git status calls the worktree clean while a finished or
  // needs-decision block report sits in it. Copy them to the main checkout before removing.
  const deliveries = path.join(wt, '.zero-friction', 'deliveries');
  if (fs.existsSync(deliveries)) for (const id of fs.readdirSync(deliveries)) {
    try { pullBlocksFromWorktrees(main, path.join(main, '.zero-friction', 'deliveries', id)); } catch {}
  }
  if (tryGit(['worktree', 'remove', '--force', wt], main) === null) return { removed: false, reason: `git worktree remove failed for ${wt}.` };
  const branchKept = branch && branch !== 'HEAD' && tryGit(['branch', '-d', branch], main) === null;
  return { removed: true, branch, ...(branchKept ? { reason: `kept branch ${branch}: it has commits that are not merged yet.` } : {}) };
}

// Clean worktrees made by worktree-create.mjs (they hold .zf-slot) and untouched for minAgeHours.
export function sweepWorktrees(root, now = Date.now(), minAgeHours = 6) {
  const dir = path.join(root, '.claude', 'worktrees');
  if (!fs.existsSync(dir)) return [];
  const removed = [];
  for (const d of fs.readdirSync(dir)) {
    const wt = path.join(dir, d);
    const slot = path.join(wt, '.zf-slot');
    if (!fs.existsSync(slot)) continue;
    const touched = Math.max(fs.statSync(slot).mtimeMs, fs.statSync(wt).mtimeMs);
    if (now - touched < minAgeHours * 3600e3) continue;
    const r = removeWorktree(wt);
    if (r.removed) removed.push(d);
  }
  return removed;
}
