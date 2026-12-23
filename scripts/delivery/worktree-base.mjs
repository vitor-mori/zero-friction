#!/usr/bin/env node
// Sets the local branch the next worktrees start from, for a while (24 hours), instead of the remote:
// a session on the base branch that opens worktrees built on an issue branch (DEV-1006), or a delivery whose
// blocks start from its delivery branch (assemble-delivery.mjs --prepare sets it). A worktree whose name is
// already published still starts from its published branch.
// Usage: worktree-base.mjs set <branch> [--hours 24] | clear | show [--json]
import { parseArgs, isMain } from '../lib/args.mjs';
import { gitRoot } from '../lib/config.mjs';
import { setBase, readBase, clearBase, staleBase, MAX_AGE_HOURS } from '../lib/worktree-base.mjs';

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const root = gitRoot(process.cwd());
  if (!root) { console.error('Not a git repository.'); process.exit(2); }
  const say = (obj, text) => console.log(flags.json ? JSON.stringify(obj) : text);
  try {
    if (_[0] === 'set' && _[1]) { const d = setBase(root, _[1], { by: 'person', hours: flags.hours ?? MAX_AGE_HOURS }); say(d, `New worktrees start from ${d.ref} for the next ${d.hours || MAX_AGE_HOURS} hours (worktree-base.mjs clear to stop).`); }
    else if (_[0] === 'clear') { const done = clearBase(root); say({ cleared: done }, done ? 'New worktrees start from the remote again.' : 'No base was set.'); }
    else if (_[0] === 'show' || !_[0]) { const d = readBase(root); const stale = staleBase(root); say(d || (stale ? { stale } : {}), d ? `New worktrees start from ${d.ref} (set ${d.at}${d.by ? ` by ${d.by}` : ''}).` : `No base in effect${stale ? ` (${stale})` : ''}: new worktrees start from the remote (or, inside a worktree, from its branch).`); }
    else { console.error('Usage: worktree-base.mjs set <branch> [--hours 24] | clear | show [--json]'); process.exit(2); }
  } catch (e) { console.error(e.message); process.exit(1); }
}
