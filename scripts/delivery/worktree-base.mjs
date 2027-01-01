#!/usr/bin/env node
// Sets the local branch the next worktrees start from, for a while (24 hours), instead of the remote:
// a session on the base branch that opens worktrees built on an issue branch (ACME-100), or a delivery whose
// blocks start from its delivery branch (assemble-delivery.mjs --prepare sets it). A worktree whose name is
// already published still starts from its published branch.
// Each branch the plugin creates also records the ref it started from (branch-start.mjs); commit, push and integrate
// count its own commits from there. `record` writes that record by hand, for a branch made before records existed
// or by hand; `of` prints the branch a delivery is built on and integrates into.
// Usage: worktree-base.mjs set <branch> [--hours 24] | clear | show [--json]
//        worktree-base.mjs record <ref> [--branch <name>] | of [<branch>] [--json]
import { parseArgs, isMain } from '../lib/args.mjs';
import { gitRoot, loadConfig } from '../lib/config.mjs';
import { setBase, readBase, clearBase, staleBase, MAX_AGE_HOURS } from '../lib/worktree-base.mjs';
import { recordStart, resolveStart, readStart, currentBranch, integrationBase } from '../lib/branch-start.mjs';
import { localBase } from '../lib/worktree-create.mjs';
import { tryGit } from '../lib/run.mjs';

const USAGE = 'Usage: worktree-base.mjs set <branch> [--hours 24] | clear | show | record <ref> [--branch <name>] | of [<branch>] [--json]';

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const root = gitRoot(process.cwd());
  if (!root) { console.error('Not a git repository.'); process.exit(2); }
  const say = (obj, text) => console.log(flags.json ? JSON.stringify(obj) : text);
  try {
    if (_[0] === 'set' && _[1]) { const d = setBase(root, _[1], { by: 'person', hours: flags.hours ?? MAX_AGE_HOURS }); say(d, `New worktrees start from ${d.ref} for the next ${d.hours || MAX_AGE_HOURS} hours (worktree-base.mjs clear to stop).`); }
    else if (_[0] === 'clear') { const done = clearBase(root); say({ cleared: done }, done ? 'New worktrees start from the remote again.' : 'No base was set.'); }
    else if (_[0] === 'show' || !_[0]) {
      const d = readBase(root); const stale = staleBase(root);
      const branch = currentBranch(root); const own = branch ? resolveStart(root, branch) : null;
      const mine = own ? ` ${branch} started from ${own.ref || own.commit.slice(0, 8)}; its own commits count from ${own.commit.slice(0, 8)} (${own.how}).` : '';
      say({ ...(d || (stale ? { stale } : {})), ...(own ? { branch, start: own } : {}) }, `${d ? `New worktrees start from ${d.ref} (set ${d.at}${d.by ? ` by ${d.by}` : ''}).` : `No base in effect${stale ? ` (${stale})` : ''}: new worktrees start from the remote (or, inside a worktree, from its branch).`}${mine}`);
    }
    else if (_[0] === 'record' && _[1]) {
      const branch = typeof flags.branch === 'string' ? flags.branch : currentBranch(root);
      if (!branch || !tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], root)) throw new Error(`no local branch ${branch || '(detached HEAD)'}`);
      if (branch === _[1]) throw new Error('a branch cannot start from itself');
      // The start is where the branch and the ref meet now, so a base amended since then still counts right.
      const commit = tryGit(['merge-base', _[1], branch], root);
      if (!commit) throw new Error(`${_[1]} and ${branch} have no commit in common`);
      const r = recordStart(root, branch, _[1], commit);
      say({ branch, ...r }, `${branch} started from ${_[1]} at ${r.commit.slice(0, 8)}; commit, push and integrate count its own commits from there.`);
    }
    else if (_[0] === 'of') {
      const { config } = loadConfig(root);
      const branch = _[1] || currentBranch(root);
      const r = branch ? integrationBase(root, config, branch, localBase(root, config)) : { ref: config.gitHost?.baseBranch || 'main', from: 'gitHost.baseBranch' };
      say({ branch, base: r.ref, from: r.from, recorded: branch ? readStart(root, branch) : null }, r.ref);
    }
    else { console.error(USAGE); process.exit(2); }
  } catch (e) { console.error(e.message); process.exit(1); }
}
