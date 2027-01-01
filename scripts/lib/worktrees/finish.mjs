// Finishing worktrees: whether a worktree's work landed elsewhere (file names compared as text, never passed back
// to git as pathspecs), the finished mark, removal once nothing would be lost, and the session-start sweep.
import fs from 'node:fs';
import path from 'node:path';
import { tryGit, zList } from '../run.mjs';
import { linkedWorktrees, worktreeGitDir, worktreeDirs, isInside, mainCheckoutRoot, samePath, linkedWorktreeOf } from '../worktree-paths.mjs';
import { resolveStart, integrationBase } from '../branch-start.mjs';
import { removeWorktree, porcelainPath, openPlans, ignoredKept } from './remove.mjs';
import { readSlot } from './ports.mjs';
import { lockedWorktrees } from './list.mjs';

const refExists = (root, ref) => !!tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root);

// What is left of a worktree's work, so a finished one is removed and not left on the disk (a person found a dozen
// on their machine, integrated days before). { path, branch, base, kind, safe, landed, reasons, own, files }:
//   landed     the branch has commits of its own and every file they changed is the same in its base (the branch it
//              started from, else gitHost.baseBranch, local or on origin): integrated, squash-merged, folded into the
//              base's one commit. Compared by content, because integrate and squash merges leave other commits.
//   contained  every commit of its own is also on another local branch
//   pushed     every commit of its own is on a remote branch (the work is safe, but may still be under way)
//   empty      no commits of its own
//   open       commits found nowhere else
// `safe` (nothing would be lost by removing it and its local branch) needs a kind other than open, no uncommitted or
// untracked file, no open plan that git does not track and no lock.
export function worktreeWork(root, wt, config = {}, { locked = false } = {}) {
  const main = mainCheckoutRoot(root);
  const status = tryGit(['status', '--porcelain'], wt);
  if (status === null) return { path: wt, kind: 'open', safe: false, landed: false, reasons: ['not a git worktree'] };
  const reasons = [];
  if (status) reasons.push(`uncommitted or untracked files: ${status.split('\n').slice(0, 5).map(porcelainPath).join(', ')}${status.split('\n').length > 5 ? ', …' : ''}`);
  const { plans } = openPlans(wt);
  if (plans.length) reasons.push(`open delivery plan(s) ${plans.join(', ')}`);
  const ignored = ignoredKept(wt, main);
  if (ignored.length) reasons.push(`ignored files that removing it would delete: ${ignored.slice(0, 5).join(', ')}${ignored.length > 5 ? ', …' : ''}`);
  if (locked) reasons.push('locked (a running agent or background session)');
  const b = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], wt);
  const branch = b && b !== 'HEAD' ? b : null;
  const tip = branch ? `refs/heads/${branch}` : (tryGit(['rev-parse', 'HEAD'], wt) || 'HEAD');
  const baseBranch = config.gitHost?.baseBranch || 'main';
  const base = branch ? integrationBase(main, config, branch).ref : baseBranch;
  const start = (branch && resolveStart(main, branch, branch)?.commit) || [base, `origin/${base}`].filter((r) => refExists(main, r)).map((r) => tryGit(['merge-base', r, tip], main)).find(Boolean) || null;
  const own = start ? Number(tryGit(['rev-list', '--count', `${start}..${tip}`], main) || 0) : null;
  // Names read with -z and compared as text, never passed back as pathspecs: a name with accents, spaces or glob
  // characters ([id].tsx) then matches itself, and a long list does not run past the Windows command line limit.
  // The delivery folder is not the work: a plan the PR carried is taken out of the base by the merge pipeline
  // (deliveriesOnMerge "pipeline", strip-deliveries.mjs), so it would never match there.
  const files = start ? zList(tryGit(['diff', '-z', '--name-only', '--no-renames', start, tip], main)).filter((f) => !f.startsWith('.zero-friction/deliveries/')) : [];
  const differs = (r) => { const out = tryGit(['diff', '-z', '--name-only', '--no-renames', r, tip], main); return out === null ? true : zList(out).some((f) => fileSet.has(f)); };
  const fileSet = new Set(files);
  const remoteName = (n) => `origin/${config.worktree?.remotePrefix || ''}${n.replace(new RegExp(`^${(config.worktree?.branchPrefix || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), '')}`;
  // Only the branch's own base: a change that undoes something the base added would match gitHost.baseBranch file
  // for file while it is in no branch. integrationBase already falls back to gitHost.baseBranch when the base is gone.
  const candidates = [...new Set([base, `origin/${base}`, remoteName(base)])].filter((r) => r !== branch && refExists(main, r));
  const landedIn = own && files.length ? candidates.find((r) => !differs(r)) : null;
  const excl = branch ? [`--exclude=${branch}`] : [];
  const elsewhere = tryGit(['rev-list', '-n', '1', tip, '--not', ...excl, '--branches', '--remotes'], main) === '';
  const onRemote = tryGit(['rev-list', '-n', '1', tip, '--not', '--remotes'], main) === '';
  const kind = landedIn ? 'landed' : own === 0 ? 'empty' : onRemote ? 'pushed' : elsewhere ? 'contained' : 'open';
  if (kind === 'open') reasons.push(own === null ? 'no start found to compare with' : `${own} commit(s) found on no other branch or remote, and ${files.length} changed file(s) not the same in ${base}`);
  return { path: wt, branch, base, landedIn: landedIn || null, kind, safe: !reasons.length, landed: kind === 'landed' && !reasons.length, reasons, own, files: files.length };
}

// Marks a worktree as finished in its .zf-slot: session start in any checkout of the repository removes it and its
// branch, for the worktree a session runs in (Windows does not delete the folder a running program is in).
// The mark records the branch and its tip, so a worktree picked up again (a new commit, another branch checked out)
// loses it; `integrated` ({ base, commit }) is integrate.mjs naming the base and the commit it made there.
export function markFinished(wt, { integrated = null } = {}) {
  const f = path.join(wt, '.zf-slot');
  let slot = {};
  try { slot = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
  const b = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], wt);
  const mark = { finished: new Date().toISOString(), branch: b && b !== 'HEAD' ? b : null, tip: tryGit(['rev-parse', 'HEAD'], wt) };
  const { integrated: _old, ...rest } = slot;
  fs.writeFileSync(f, JSON.stringify({ ...rest, ...mark, ...(integrated?.base && integrated?.commit ? { integrated } : {}) }, null, 2) + '\n');
}

// Whether integrate.mjs's word still holds: the commit it made is still in the base, local or on origin. A base
// reset or amended since then drops it, and the normal checks decide.
function integrationHolds(root, integrated) {
  if (!integrated?.base || !integrated?.commit || !refExists(root, integrated.commit)) return false;
  return [integrated.base, `origin/${integrated.base}`].some((r) => refExists(root, r) && tryGit(['merge-base', '--is-ancestor', integrated.commit, r], root) !== null);
}

// Removes a finished worktree and its local branch, after worktreeWork says nothing would be lost. `current` is the
// checkout the caller runs in: that one is only marked. `allow` lists the kinds that count as finished (a pushed or
// empty worktree only when the person or session names it). Returns { path, branch, kind, done: 'removed' | 'marked'
// | 'kept', reason, branchDeleted }. `integrated` ({ base, commit }) is integrate.mjs saying the work is in that base
// as that commit: the files are not compared, because the base may also have changed them, but only while the commit
// is still in the base; uncommitted files, plans and locks still keep it.
export function finishWorktree(root, wt, config = {}, { current = process.cwd(), allow = ['landed', 'contained', 'pushed', 'empty'], locked = false, dryRun = false, integrated = null } = {}) {
  let w = worktreeWork(root, wt, config, { locked });
  if (w.kind === 'open' && integrationHolds(mainCheckoutRoot(root), integrated)) {
    const reasons = w.reasons.filter((r) => !/found on no other branch or remote|no start found/.test(r));
    w = { ...w, kind: 'landed', base: integrated.base, landedIn: integrated.base, reasons, safe: !reasons.length, landed: !reasons.length };
  }
  const base = { path: wt, branch: w.branch, kind: w.kind, base: w.base };
  if (!w.safe) return { ...base, done: 'kept', reason: w.reasons.join('; ') };
  if (!allow.includes(w.kind)) return { ...base, done: 'kept', reason: w.kind === 'pushed' ? 'pushed but not in its base yet (name it to remove it anyway)' : `${w.kind}: name it to remove it` };
  const here = linkedWorktreeOf(path.resolve(current));
  if (here && samePath(here, wt)) {
    if (!dryRun) markFinished(wt, { integrated });
    return { ...base, done: dryRun ? 'would mark' : 'marked', reason: 'this session runs in it: a session start an hour or more later removes it and its branch' };
  }
  if (dryRun) return { ...base, done: 'would remove' };
  const r = removeWorktree(wt);
  if (!r.removed) return { ...base, done: 'kept', reason: r.reason };
  const main = mainCheckoutRoot(root);
  let branchDeleted = !w.branch || !tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${w.branch}`], main);
  if (!branchDeleted) branchDeleted = tryGit(['branch', '-D', w.branch], main) !== null;
  return { ...base, done: 'removed', branchDeleted, ...(branchDeleted ? {} : { reason: `branch ${w.branch} could not be deleted` }) };
}

const MARK_WAIT_MS = 3600e3;

// When a worktree was last used, as far as the disk shows without reading every file: its .zf-slot and top folder
// (files added or removed there), and git's own files for it, which change with every commit, checkout, reset and
// git add (logs/HEAD, HEAD, index). An edit deep in src/ changes none of the first two, but a session that edits
// also stages or commits, and a dirty worktree is never swept anyway.
export function lastTouched(wt) {
  const gitdir = worktreeGitDir(wt);
  const files = [path.join(wt, '.zf-slot'), wt, ...(gitdir ? [path.join(gitdir, 'logs', 'HEAD'), path.join(gitdir, 'HEAD'), path.join(gitdir, 'index')] : [])];
  let t = 0;
  for (const f of files) { try { t = Math.max(t, fs.statSync(f).mtimeMs); } catch {} }
  return t;
}

// Session start: removes the worktrees marked finished (wt.mjs finish, integrate.mjs) an hour after the mark (the
// session that marked it may still be open in it, and git locks only agents' and background sessions'), wherever they are and
// whoever made them, after checking again that nothing would be lost, with their branch; and clean worktrees the
// plugin made (they hold .zf-slot, not marked adopted or external) in the worktree folder or the old default,
// untouched for minAgeHours (lastTouched), with their branch, when their work landed in its base, is on another
// local branch or has no commits of its own (a pushed or open one stays). Worktrees anywhere else, or another
// tool's, are never swept unless marked; the checkout the session runs in never is.
// `deadline` (a time in ms, as Date.now() gives): no worktree is looked at once it has passed, so one slow sweep does
// not keep the session-start hook past its time limit; the rest waits for the next sweep.
export function sweepWorktrees(root, now = Date.now(), minAgeHours = 6, config = {}, { current = null, deadline = Infinity } = {}) {
  const main = mainCheckoutRoot(root);
  const dirs = worktreeDirs(main, config);
  const locked = lockedWorktrees(main);
  const here = current ? linkedWorktreeOf(path.resolve(current)) : null;
  const removed = [];
  for (const wt of linkedWorktrees(main)) {
    if (Date.now() > deadline) break;
    if (here && samePath(here, wt)) continue;
    const own = readSlot(wt);
    if (own?.finished) {
      // Picked up again after the mark (a new commit, another branch checked out): the mark goes, the worktree stays.
      const b = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], wt);
      if ((own.branch ?? null) !== (b && b !== 'HEAD' ? b : null) || (own.tip && own.tip !== tryGit(['rev-parse', 'HEAD'], wt))) {
        const { finished, branch, tip, integrated, ...rest } = own;
        fs.writeFileSync(path.join(wt, '.zf-slot'), JSON.stringify(rest, null, 2) + '\n');
        continue;
      }
      if (now - Date.parse(own.finished) < MARK_WAIT_MS) continue;
      const r = finishWorktree(main, wt, config, { current: main, locked: locked.has(wt), integrated: own.integrated || null });
      if (r.done === 'removed') removed.push(path.basename(wt));
      continue;
    }
    if (!dirs.some((d) => isInside(wt, d))) continue;
    if (!own || own.adopted || own.external || locked.has(wt)) continue;
    if (now - lastTouched(wt) < minAgeHours * 3600e3) continue;
    // Only work that is somewhere else already: landed in its base, contained in another branch, or no commits of its
    // own. A pushed or open branch may still be under way in a session that only reads or runs it.
    const r = finishWorktree(main, wt, config, { current: main, allow: ['landed', 'contained', 'empty'] });
    if (r.done === 'removed') removed.push(path.basename(wt));
  }
  return removed;
}

// Worktrees whose work already landed in their base and that nothing keeps (safe to remove), still on the disk:
// named at session start and by the exit gate, so a session does not call the work done and leave them.
// `deadline` as for sweepWorktrees: the worktrees not read by then are left out.
export function finishedWorktrees(root, config = {}, { deadline = Infinity } = {}) {
  const main = mainCheckoutRoot(root);
  const locked = lockedWorktrees(main);
  const out = [];
  for (const wt of linkedWorktrees(main)) {
    if (Date.now() > deadline) break;
    const w = { ...worktreeWork(main, wt, config, { locked: locked.has(wt) }), marked: !!readSlot(wt)?.finished };
    if (w.landed) out.push(w);
  }
  return out;
}
