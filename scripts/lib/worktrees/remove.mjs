// Removing a worktree the plugin made, with what keeps one (uncommitted files, an open plan) and its branch after.
// Used by the WorktreeRemove hook and, because Claude Code does not always call that hook (for example in
// non-interactive runs), by session start for leftovers.
import fs from 'node:fs';
import path from 'node:path';
import { tryGit, git as execGit, gitCommonDir, sleep } from '../run.mjs';
import { dropInstalls } from '../plugin-scope.mjs';
import { pullBlocksFromWorktrees } from '../delivery.mjs';
import { allCheckouts, samePath } from '../worktree-paths.mjs';
import { stopCodegraph } from './codegraph.mjs';

// Removes a worktree with no uncommitted changes; deletes its branch only when it has no unmerged commits. Stops the
// worktree's codegraph daemon first and drops the plugin install records of the folder after. `discard` (the person
// said to throw the changes away) removes it with its uncommitted, staged and untracked files, and says which.
export function removeWorktree(wt, { discard = false } = {}) {
  const status = tryGit(['status', '--porcelain'], wt);
  if (status === null) return { removed: false, reason: `${wt} is not a git worktree; left as is.` };
  const loose = status ? status.split('\n').filter(Boolean).map(porcelainPath) : [];
  if (loose.length && !discard) return { removed: false, reason: `kept ${wt}: it has uncommitted, staged or untracked files (${loose.slice(0, 5).join(', ')}${loose.length > 5 ? ', …' : ''}). Commit them; only when the person said to throw them away, wt.mjs remove ${path.basename(wt)} --discard (--force does not do that: it only takes another tool's worktree).` };
  const branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], wt);
  const common = gitCommonDir(wt);
  const main = common ? path.dirname(common) : path.resolve(wt, '..', '..', '..');
  // Plans live in the checkout the work happens in and are gitignored unless deliveriesInGit is on, so a worktree
  // that holds an open plan (plan.md) git does not track keeps it: removing the folder would delete the plan with it.
  const { ids, plans } = openPlans(wt);
  if (plans.length) return { removed: false, reason: `kept ${wt}: it holds the open delivery plan(s) ${plans.join(', ')}. Close them (close-plan.mjs), or move each folder to the checkout that continues the work, then remove the worktree.` };
  // Block files are gitignored, so git status calls the worktree clean while a finished or needs-decision block
  // report sits in it. Copy them to the checkout that holds their plan before removing.
  for (const id of ids) {
    const home = allCheckouts(main).find((top) => !samePath(top, wt) && fs.existsSync(path.join(top, '.zero-friction', 'deliveries', id, 'plan.md')));
    try { pullBlocksFromWorktrees(main, path.join(home || main, '.zero-friction', 'deliveries', id)); } catch {}
  }
  const daemon = stopCodegraph(wt);
  let gone = tryGit(['worktree', 'remove', '--force', wt], main) !== null;
  // A file another process just let go of (Windows) can need a moment.
  if (!gone) { sleep(1000); gone = tryGit(['worktree', 'remove', '--force', wt], main) !== null; }
  if (!gone) {
    let msg = '';
    try { execGit(['worktree', 'remove', '--force', wt], main); } catch (e) { msg = String(e.stderr || e.message || '').trim().split('\n').pop(); }
    return { removed: false, reason: `git worktree remove failed for ${wt}${msg ? `: ${msg}` : ''}${daemon !== 'none' && daemon !== 'stopped' ? ` (${daemon})` : ''}. A program with a file open in it (an editor, a dev server, a terminal) keeps it; close it and run wt.mjs remove again.` };
  }
  // git leaves the folder when it cannot delete links in it (Windows junctions for node_modules, linked files): a
  // folder that holds only links and empty folders goes too; one with a real file stays and is named.
  const leftover = fs.existsSync(wt) ? removeLinkOnly(wt) : null;
  const plugins = dropInstalls(wt);
  const branchKept = branch && branch !== 'HEAD' && !dropBranch(main, branch);
  return { removed: true, branch, plugins, ...(loose.length ? { discarded: loose } : {}), ...(leftover && leftover !== 'removed' ? { leftover } : {}), ...(daemon === 'stopped' ? { codegraph: 'stopped' } : {}), ...(branchKept ? { reason: `kept branch ${branch}: it has commits that no other branch or remote has. Push or merge them, or delete it with git branch -D ${branch}.` } : {}) };
}

// The path of a `git status --porcelain` line, also the first one, which git()'s trim took the leading space off.
export const porcelainPath = (l) => l.replace(/^[ MADRCUT?!]{1,2}\s+/, '');

// The delivery folders a worktree holds, and the open plans among them that git does not track (they would go with
// the folder).
export function openPlans(wt) {
  const deliveries = path.join(wt, '.zero-friction', 'deliveries');
  const ids = fs.existsSync(deliveries) ? fs.readdirSync(deliveries) : [];
  return { ids, plans: ids.filter((id) => fs.existsSync(path.join(deliveries, id, 'plan.md')) && !tryGit(['ls-files', '--', `.zero-friction/deliveries/${id}/plan.md`], wt)) };
}

// Removes a folder git left behind when it holds only links (symbolic links, Windows junctions) and empty folders. A
// link is removed itself, never followed. Returns 'removed', or the first real file found (the folder then stays).
export function removeLinkOnly(dir) {
  const walk = (d) => {
    for (const e of fs.readdirSync(d)) {
      const p = path.join(d, e);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) { const r = walk(p); if (r) return r; continue; }
      return p;
    }
    return null;
  };
  try {
    const real = walk(dir);
    if (real) return real;
    const drop = (d) => {
      for (const e of fs.readdirSync(d)) {
        const p = path.join(d, e);
        const st = fs.lstatSync(p);
        if (st.isSymbolicLink()) { try { fs.unlinkSync(p); } catch { fs.rmdirSync(p); } } else drop(p);
      }
      fs.rmdirSync(d);
    };
    drop(dir);
    return 'removed';
  } catch (e) { return `${dir} (${e.code || e.message})`; }
}

// Deletes a removed worktree's branch when every commit on it is also on another branch or a remote: a branch that
// started from ACME-100 or origin/release and got no commits of its own goes, whatever master holds. git branch -d
// alone only looks at the main checkout's HEAD, so it kept those. --exclude is read under refs/heads/ by --branches.
// Returns true when the branch is gone.
export function dropBranch(root, branch) {
  const own = tryGit(['rev-list', '-n', '1', `refs/heads/${branch}`, '--not', `--exclude=${branch}`, '--branches', '--remotes'], root);
  if (own === null || own !== '') return false;
  return tryGit(['branch', '-D', branch], root) !== null;
}
