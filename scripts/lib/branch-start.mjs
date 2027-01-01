// Where a branch's own work starts. A worktree made from a base branch that is not the default one (an issue branch
// such as ACME-100 that sits one commit on top of master) carries that base's commits; counting "own commits" from
// master would take ACME-100's commit for the delivery's own, and a one-commit-per-branch project would amend it.
//
// When the plugin creates a branch (wt.mjs create, the WorktreeCreate hook, assemble-delivery) it records the ref the
// branch started from and the commit it was at, in git's own config:
//   branch.<name>.zfBase        the ref (a local branch, origin/<branch>, or a commit when started from one)
//   branch.<name>.zfBaseCommit  the commit the branch started at
// The config is shared by every worktree and keyed by branch, not by folder, so it survives wt.mjs move and any
// git worktree move, git branch -m carries it and git branch -D drops it. Reading it is one git call.
import { git, tryGit, workBase } from './run.mjs';

const isAncestor = (root, a, b) => tryGit(['merge-base', '--is-ancestor', a, b], root) !== null;
const commitOf = (root, ref) => tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root);

export function currentBranch(root) {
  const b = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], root);
  return b && b !== 'HEAD' ? b : null;
}

// Records where `branch` started. `commit` defaults to what `ref` points at now. Returns { ref, commit } or null.
export function recordStart(root, branch, ref, commit) {
  const sha = commit || commitOf(root, ref);
  if (!branch || !ref || !sha) return null;
  git(['config', `branch.${branch}.zfBase`, ref], root);
  git(['config', `branch.${branch}.zfBaseCommit`, sha], root);
  return { ref, commit: sha };
}

// The record of `branch` (default: the current branch), or null: { branch, ref, commit }.
export function readStart(root, branch = currentBranch(root)) {
  if (!branch) return null;
  const out = tryGit(['config', '--get-regexp', `^branch\\.${branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.zfbase`], root);
  if (!out) return null;
  const rec = { branch };
  for (const line of out.split('\n')) {
    const [key, ...rest] = line.split(' ');
    if (/\.zfbase$/i.test(key)) rec.ref = rest.join(' ');
    else if (/\.zfbasecommit$/i.test(key)) rec.commit = rest.join(' ');
  }
  return rec.ref || rec.commit ? rec : null;
}

// The commit `tip`'s own work starts after, from its record: { commit, ref, how } or null when there is no record or
// nothing in it still applies.
// - The base ref still exists: the merge-base with it, which follows a base that moved forward and was merged or
//   rebased into the branch.
// - The base was rewritten after the branch started (ACME-100 amended, so its old commit is only on this branch):
//   the merge-base falls back to master, below the recorded commit, so the recorded commit is used while the branch
//   still contains it. The base's old commit is then still not counted as the branch's own.
// - The base ref is gone (deleted, or a commit that was never a branch): the recorded commit, while the branch
//   contains it.
// - Neither applies (the branch was rebased onto something else and the base is gone): null, and callers fall back to
//   gitHost.baseBranch as before.
export function resolveStart(root, branch = currentBranch(root), tip = branch || 'HEAD') {
  const rec = readStart(root, branch);
  if (!rec) return null;
  const recorded = rec.commit && commitOf(root, rec.commit) && isAncestor(root, rec.commit, tip) ? rec.commit : null;
  const merged = rec.ref && commitOf(root, rec.ref) ? tryGit(['merge-base', rec.ref, tip], root) : null;
  if (merged && recorded) {
    return isAncestor(root, recorded, merged) ? { commit: merged, ref: rec.ref, how: 'merge-base' } : { commit: recorded, ref: rec.ref, how: 'recorded (the base was rewritten)' };
  }
  if (merged) return { commit: merged, ref: rec.ref, how: 'merge-base' };
  if (recorded) return { commit: recorded, ref: rec.ref, how: 'recorded (the base ref is gone)' };
  return null;
}

// Where the current work started, for everything that asks "what has this branch added": the recorded start of the
// current branch, else the merge-base with gitHost.baseBranch (workBase, the behavior before records).
export function ownBase(root, config = {}) {
  const r = resolveStart(root);
  if (r) return r.commit;
  return workBase(root, config.gitHost?.baseBranch || 'main');
}

// The same for any branch, checked out or not: recorded start, else the merge-base with gitHost.baseBranch (or with
// origin/<base> for the base branch itself).
export function ownBaseOf(root, config, branch) {
  const r = resolveStart(root, branch, branch);
  if (r) return r.commit;
  const base = config.gitHost?.baseBranch || 'main';
  const ref = branch !== base ? base : `origin/${base}`;
  if (!commitOf(root, ref)) return null;
  return tryGit(['merge-base', ref, branch], root) || null;
}

// A record's ref as a local branch name (origin/ACME-100 -> ACME-100 when that local branch exists), or null.
export function localBranchOf(root, ref) {
  if (!ref) return null;
  if (tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${ref}`], root)) return ref;
  const bare = ref.replace(/^origin\//, '');
  return bare !== ref && tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${bare}`], root) ? bare : null;
}

// The branch a delivery is built on and integrates into by default: the local branch it was recorded to start from,
// then the local base new worktrees start from (`local`: worktree-create's localBase, which is the base set with
// worktree-base.mjs, or the branch of the worktree the command runs in), unless that is the delivery branch itself,
// then gitHost.baseBranch. An explicit --base wins over all three; callers check it first. Returns { ref, from }.
export function integrationBase(root, config, branch, local = null) {
  const rec = readStart(root, branch);
  const recorded = localBranchOf(root, rec?.ref);
  if (recorded && recorded !== branch) return { ref: recorded, from: `the start recorded for ${branch}` };
  if (local?.ref && local.ref !== branch) return { ref: local.ref, from: local.why || local.ref };
  return { ref: config.gitHost?.baseBranch || 'main', from: 'gitHost.baseBranch' };
}
