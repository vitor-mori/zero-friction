#!/usr/bin/env node
// Branch-only mode: brings a delivery branch into its base as one change. Without --confirm it only prints the plan.
// The base defaults to the branch the delivery started from (recorded when the plugin created it), then the local base
// (worktree-base.mjs set, or the branch of the worktree this runs in), then gitHost.baseBranch; --base wins.
// Only the delivery's own work goes in: the commits after its recorded start (branch-start.mjs), joined into one change
// and applied on the base, so a base that was amended after the delivery started (ACME-100) does not get its old
// commit a second time.
// commits.landing decides how it lands, as commit.mjs does on a branch:
//   single  the base holds one commit per branch: when the base is a branch of its own (not gitHost.baseBranch or the
//           remote's default) and already has its commit, the delivery is folded into that commit (amend); otherwise
//           it becomes the base's one new commit
//   squash, merge  one new commit on the base, with the message (the behavior before landing was read here)
// The base is changed where it is checked out (its own worktree, such as ACME-100's), never switched in another
// checkout that has it; a base checked out nowhere is checked out in the main checkout.
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { git, tryGit } from '../lib/run.mjs';
import { worktreeOfBranch, finishWorktree } from '../lib/worktrees.mjs';
import { mainCheckoutRoot, samePath } from '../lib/worktree-paths.mjs';
import { resolve as commitSettings, buildMessage } from '../commits/commit-convention.mjs';
import { ownBaseOf, resolveStart, integrationBase } from '../lib/branch-start.mjs';
import { defaultBranch, localBase } from '../lib/worktree-create.mjs';

// The base a delivery branch integrates into when --base is not given.
export function defaultIntegrationBase(root, config, branch) {
  return integrationBase(root, config, branch, localBase(root, config));
}

const count = (root, range) => Number(tryGit(['rev-list', '--count', range], root) || 0);

// The message when none is given, in the project's convention (commit-convention/build.mjs), so a commit-msg hook
// that checks it lets it through: "feat: deliver ACME-100" with Conventional Commits (the issue key where the
// settings put it, a change line where the project lists them), "Deliver ACME-100" without a convention.
export function defaultMessage(branch, { convention, settings }) {
  const id = branch.replace(/^delivery\//, '');
  if (convention !== 'conventional') return `Deliver ${id}`;
  const type = ['feat', 'chore'].find((t) => settings.types.includes(t)) || settings.types[0];
  const issue = /^[A-Z][A-Z0-9]+-\d+$/.test(id) ? id : '';
  const subject = `deliver ${issue && settings.issueKey === 'subject' ? 'the change' : id}`;
  // A required scope the project fixes to one name (particles) is that name; otherwise none is guessed.
  const list = settings.scopeList || [];
  const scope = settings.requireScope && list.length === 1 ? list[0] : undefined;
  return buildMessage({ type, ...(scope ? { scope } : {}), subject, issue, changes: settings.changeLines ? [{ type, text: subject }] : [] }, { convention, settings }).trimEnd();
}

// Whether the delivery folds into the base's one commit: landing single, a base that is a branch of its own, and a
// commit of its own on it.
function foldPlan(root, config, base, landing) {
  if (landing !== 'single') return { fold: false };
  const mainBases = [config.gitHost?.baseBranch || 'main', defaultBranch(root, config)];
  if (mainBases.includes(base)) return { fold: false };
  const start = ownBaseOf(root, config, base);
  const own = start ? count(root, `${start}..${base}`) : 0;
  return { fold: own >= 1, baseCommits: own };
}

export function integrate(root, branch, base, message, confirm, config = {}, { current = process.cwd() } = {}) {
  if (!tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], root)) throw new Error(`Branch ${branch} not found`);
  if (!tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${base}`], root)) throw new Error(`Base branch ${base} not found`);
  // Where the delivery's own work starts: its recorded start, else the merge-base with the base (as before records).
  const start = resolveStart(root, branch, branch)?.commit || tryGit(['merge-base', base, branch], root);
  if (!start) throw new Error(`${branch} and ${base} have no commit in common.`);
  const ahead = count(root, `${start}..${branch}`);
  const behind = count(root, `${branch}..${base}`);
  const files = (tryGit(['diff', '--name-only', start, branch], root) || '').split('\n').filter(Boolean);
  const convention = commitSettings(root, config);
  const landing = convention.settings.landing;
  const { fold, baseCommits } = foldPlan(root, config, base, landing);
  const planned = { branch, base, ahead, behind, files, landing, action: fold ? 'amend' : 'commit', ...(baseCommits !== undefined ? { baseCommits } : {}),
    message: message || (fold ? '' : defaultMessage(branch, convention)) };
  const notes = [];
  if (fold && baseCommits > 1) notes.push(`${base} has ${baseCommits} commits of its own and lands one: the delivery is folded into the last; join them with commit.mjs squash`);
  if (fold && !message) notes.push(`${base}'s commit message is kept; add the delivery's lines with commit.mjs --amend yes --file <message> in ${base}'s checkout`);
  if (fold && tryGit(['rev-parse', '--verify', '--quiet', `${base}@{upstream}`], root)) notes.push(`${base} is published: the amended commit needs push.mjs --force`);
  planned.notes = notes;
  if (!confirm) return { ...planned, done: false };
  if (!ahead || !files.length) throw new Error(`${branch} has nothing that ${base} lacks.`);
  // Only committed work is integrated: what is not committed in the branch's worktree would stay behind, and the
  // worktree is removed after.
  const source = worktreeOfBranch(root, branch);
  const loose = source ? tryGit(['status', '--porcelain'], source) : '';
  if (loose) throw new Error(`Uncommitted or untracked files in ${source}, where ${branch} is checked out: commit or discard them first (${loose.split('\n').slice(0, 5).map((l) => l.replace(/^[ MADRCUT?!]{1,2}\s+/, '')).join(', ')}).`);
  // The base changes where it is checked out; a base checked out nowhere is checked out in the main checkout.
  // The main checkout, never the checkout this runs in: run from the branch's own worktree, that would put the base
  // in the folder that is removed next.
  const main = mainCheckoutRoot(root);
  const at = worktreeOfBranch(root, base);
  const where = at || main;
  if (tryGit(['status', '--porcelain', '--untracked-files=no'], where)) throw new Error(`Uncommitted changes in ${where}, where ${base} is checked out.`);
  // What the main checkout had before the base was checked out there, put back afterwards, on success too: a branch
  // name, or the commit of a detached HEAD.
  const originalName = at ? null : tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], main);
  const original = originalName === 'HEAD' ? tryGit(['rev-parse', 'HEAD'], main) : originalName;
  const restore = () => {
    // The delivery branch itself goes after this, so the main checkout stays on the base instead.
    if (!original || original === base || original === branch) return null;
    return tryGit(['checkout', '-q', ...(originalName === 'HEAD' ? ['--detach'] : []), original], main) !== null ? original : false;
  };
  if (!at) git(['checkout', '-q', base], main);
  // The delivery's own work as one commit on top of its start, then picked onto the base: the change since the start,
  // three-way merged with the base as it is now.
  const squashed = git(['commit-tree', `${branch}^{tree}`, '-p', start, '-m', `zero-friction: ${branch} as one change`], root);
  // Only a conflict of the pick itself is fixed by a rebase; a refused commit (the commit-msg hook, a pre-commit
  // check) says why in git's own words.
  let picking = true;
  try {
    git(['cherry-pick', '--no-commit', squashed], where);
    picking = false;
    if (!tryGit(['diff', '--cached', '--name-only'], where)) throw new Error(`${base} already has every change of ${branch}`);
    if (fold) git(['commit', '-q', '--amend', ...(message ? ['-m', message] : ['--no-edit'])], where);
    else git(['commit', '-q', '-m', planned.message], where);
  } catch (e) {
    tryGit(['cherry-pick', '--abort'], where);
    tryGit(['reset', '-q', '--merge'], where);
    restore();
    const why = String(e.stderr || e.message).trim();
    throw new Error(picking ? `Integration failed (rebase ${branch} on ${base} first): ${why.split('\n')[0]}` : `Integration failed, the commit on ${base} was refused: ${why.split('\n').slice(0, 6).join(' ')}`);
  }
  const restored = restore();
  if (restored === false) notes.push(`the main checkout ${main} stays on ${base}: switching back to ${original} failed`);
  // The branch's worktree goes with the branch, now that its work is in the base (finishWorktree checks again that
  // nothing would be lost). The worktree this runs in is marked instead, and a session start an hour or more later removes it.
  let worktree = 'none';
  let worktreeNote = '';
  if (source && !samePath(source, main)) {
    const f = finishWorktree(root, source, config, { current, integrated: { base, commit: git(['rev-parse', base], root) } });
    worktree = f.done;
    if (f.done === 'kept') worktreeNote = f.reason;
  }
  if (!worktreeOfBranch(root, branch)) tryGit(['branch', '-D', branch], root);
  const branchDeleted = !tryGit(['branch', '--list', branch], root);
  return { ...planned, done: true, at: where, commit: git(['rev-parse', '--short', base], root), branchDeleted, worktree, ...(restored ? { restored } : {}), ...(source ? { worktreePath: source } : {}), ...(worktreeNote ? { worktreeNote } : {}) };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'confirm']);
  const { root, config } = loadConfig();
  if (!_[0]) { console.error('Usage: integrate.mjs <branch> [--base <branch>] [--message "..."] [--confirm]'); process.exit(2); }
  try {
    const base = typeof flags.base === 'string' ? flags.base : defaultIntegrationBase(root, config, _[0]).ref;
    const r = integrate(root, _[0], base, typeof flags.message === 'string' ? flags.message : '', !!flags.confirm, config);
    const how = r.action === 'amend' ? `fold ${r.branch} into ${r.base}'s one commit (commits.landing single)` : `squash ${r.branch} into ${r.base} as one new commit`;
    if (flags.json) console.log(JSON.stringify(r));
    else if (r.done) console.log(`${r.action === 'amend' ? 'Folded' : 'Squash-merged'} ${r.branch} into ${r.base} as ${r.commit} (in ${r.at}).${r.worktree === 'removed' ? ` Removed its worktree ${r.worktreePath}.` : r.worktree === 'marked' ? ` This session runs in its worktree ${r.worktreePath}: marked finished, a session start an hour or more later removes it and the branch. Say so in the report.` : r.worktree === 'kept' ? ` Kept its worktree ${r.worktreePath}: ${r.worktreeNote}; then run wt.mjs finish ${path.basename(r.worktreePath)}.` : ''}${r.branchDeleted || r.worktree === 'marked' ? '' : ` ${r.branch} was not deleted; delete it by hand.`}${r.notes.length ? `\nNote: ${r.notes.join('; ')}.` : ''}`);
    else console.log(`Would ${how}: ${r.ahead} commit(s), ${r.files.length} file(s)${r.behind ? `, ${r.behind} commit(s) behind the base` : ''}.${r.notes.length ? ` Note: ${r.notes.join('; ')}.` : ''} Run again with --confirm after the person's OK.`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
