// Other checkouts of the same repository working on the same base. Two sessions that each start from DEV-1006 and
// both edit nx.json, or the same tool's tsconfig, meet only when the second one integrates; listing what each
// sibling changed, and which of those files this checkout changed too, lets the session say so before it edits.
//
// A sibling is a worktree (the main checkout included) whose branch started from the same base as this one, starts
// from this branch, or is that base itself. What it changed counts from its own start: commits, staged and unstaged
// edits and untracked files, so work that is only staged still shows.
import path from 'node:path';
import { tryGit, changedFiles } from './run.mjs';
import { readStart, ownBaseOf, currentBranch } from './branch-start.mjs';

const bare = (ref) => (ref ? String(ref).replace(/^refs\/heads\//, '').replace(/^origin\//, '') : null);
const SKIP = (f) => f.startsWith('.zero-friction/') || f === '.zf-slot';

function worktrees(root) {
  const out = tryGit(['worktree', 'list', '--porcelain'], root) || '';
  return out.split('\n\n').filter(Boolean).map((b) => {
    const wt = (b.match(/^worktree (.+)$/m) || [])[1];
    const branch = (b.match(/^branch refs\/heads\/(.+)$/m) || [])[1] || null;
    return wt ? { path: path.resolve(wt), branch } : null;
  }).filter(Boolean);
}

// The base this checkout works on: its recorded start, else gitHost.baseBranch.
export function baseOf(root, config = {}, branch = currentBranch(root)) {
  return bare(readStart(root, branch)?.ref) || config.gitHost?.baseBranch || 'main';
}

// [{ path, branch, base, files, shared }] for every other checkout on the same base that changed something.
// `shared` is the part of `files` this checkout changed too. `max` caps how many checkouts are read.
export function siblingWork(root, config = {}, { max = 8 } = {}) {
  const here = path.resolve(root);
  const branch = currentBranch(root);
  const base = baseOf(root, config, branch);
  const start = ownBaseOf(root, config, branch || 'HEAD');
  const mine = new Set(changedFiles(root, null, start || undefined).filter((f) => !SKIP(f)));
  const rows = [];
  for (const wt of worktrees(root)) {
    if (rows.length >= max) break;
    if (wt.path === here || !wt.branch || wt.branch === branch) continue;
    const theirBase = baseOf(root, config, wt.branch);
    const related = theirBase === base || theirBase === branch || wt.branch === base;
    if (!related) continue;
    // The checkout of the base itself (DEV-1006, whose own commit sits on master) counts only what it changed after
    // this checkout started from it: its whole branch since master is the base, not sibling work (it once showed as
    // "3740 files").
    const from = wt.branch === base && start ? start : ownBaseOf(root, config, wt.branch);
    if (!from) continue;
    const files = changedFiles(wt.path, null, from).filter((f) => !SKIP(f));
    if (!files.length) continue;
    rows.push({ path: wt.path, branch: wt.branch, base: theirBase, files, shared: files.filter((f) => mine.has(f)) });
  }
  return { base, branch, rows };
}

// One line per sibling, for status.mjs and the session start.
export function describeSiblings({ base, rows }, { maxFiles = 6 } = {}) {
  return rows.map((r) => {
    const list = (fs) => fs.slice(0, maxFiles).join(', ') + (fs.length > maxFiles ? `, +${fs.length - maxFiles}` : '');
    const shared = r.shared.length ? `; also changed here: ${list(r.shared)}` : '';
    return `${r.branch} (on ${r.base === base ? base : r.base}, ${r.path}): ${r.files.length} file(s): ${list(r.files)}${shared}`;
  });
}
