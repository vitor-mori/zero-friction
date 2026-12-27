#!/usr/bin/env node
// Builds branch delivery/<id> in its own worktree (<worktree.dir>/delivery-<id>) and merges each block branch into it.
// The main checkout is never switched.
// --prepare (no --branches needed): creates the delivery branch and worktree when missing and makes it the base the
// next worktrees start from (worktree-base.mjs), so each block's worktree is built on the delivery branch with the
// blocks merged so far. close-plan.mjs clears that base.
// The base defaults to the start recorded for delivery/<id>, then the local base (worktree-base.mjs set, or the branch
// of the worktree this runs in), then gitHost.baseBranch; --base wins. A new delivery branch records where it started.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { loadConfig, gitRoot } from '../lib/config.mjs';
import { git, tryGit } from '../lib/run.mjs';
import { validId } from '../lib/delivery.mjs';
import { writeSlot, worktreeOfBranch } from '../lib/worktrees.mjs';
import { worktreesDir } from '../lib/worktree-paths.mjs';
import { setBase } from '../lib/worktree-base.mjs';
import { recordStart, integrationBase } from '../lib/branch-start.mjs';
import { localBase } from '../lib/worktree-create.mjs';

// The base of delivery/<id> when --base is not given.
export function defaultBase(root, config, id) {
  return integrationBase(root, config, `delivery/${id}`, localBase(root, config)).ref;
}

export function assemble(cwd, id, branches, base, { prepare = false } = {}) {
  if (!validId(id)) throw new Error(`Invalid delivery id ${id}`);
  const root = gitRoot(cwd);
  if (!root) throw new Error('Not a git repository');
  const target = `delivery/${id}`;
  const { config } = loadConfig(root);
  const wt = worktreeOfBranch(root, target) || path.join(worktreesDir(root, config), `delivery-${id}`);
  if (!fs.existsSync(path.join(wt, '.git'))) {
    fs.mkdirSync(path.dirname(wt), { recursive: true });
    const exists = tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${target}`], root);
    git(exists ? ['worktree', 'add', wt, target] : ['worktree', 'add', '-b', target, wt, base], root);
    if (!exists) { try { recordStart(root, target, base); } catch { /* counting falls back to gitHost.baseBranch */ } }
    try { writeSlot(root, wt, config); } catch { /* ports are a convenience here */ }
  }
  if (prepare) setBase(root, target, { by: `delivery ${id}` });
  // A conflict only when git left unmerged files; any other failure (untracked files in the way, a hook, a lock) is
  // reported with git's own words, since resolving conflicts would not fix it.
  const merged = []; const skipped = []; let conflict = null; let failed = null;
  // A block branch the session-start sweep removed once its commits were on the delivery branch: its merge commit is
  // there, so it counts as merged instead of stopping the run.
  const message = (b) => `Merge block ${b} into ${target}`;
  let mergedBefore = null;
  for (const b of branches) {
    if (!tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${b}`], root)) {
      if (mergedBefore === null) mergedBefore = new Set((tryGit(['log', '--merges', '--format=%s', `refs/heads/${target}`], root) || '').split('\n'));
      if (mergedBefore.has(message(b))) { skipped.push(b); continue; }
      throw new Error(`Branch ${b} not found`);
    }
    try { git(['merge', '--no-ff', '-q', '-m', message(b), b], wt); merged.push(b); }
    catch (e) {
      const files = (tryGit(['diff', '--name-only', '--diff-filter=U'], wt) || '').split('\n').filter(Boolean);
      tryGit(['merge', '--abort'], wt);
      if (files.length) conflict = { branch: b, files };
      else failed = { branch: b, error: String(e.stderr || e.stdout || e.message || '').trim().split('\n').slice(0, 6).join('\n') };
      break;
    }
  }
  return { branch: target, worktree: wt, merged, ...(skipped.length ? { alreadyMerged: skipped } : {}), conflict, ...(failed ? { failed } : {}) };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'prepare']);
  const { root, config } = loadConfig();
  const branches = list(flags.branches);
  if (!_[0] || (!branches.length && !flags.prepare)) { console.error('Usage: assemble-delivery.mjs <id> (--branches a,b | --prepare) [--base main]'); process.exit(2); }
  try {
    const base = typeof flags.base === 'string' ? flags.base : defaultBase(gitRoot(process.cwd()) || root, config, _[0]);
    const r = assemble(process.cwd(), _[0], branches, base, { prepare: !!flags.prepare });
    if (flags.json) console.log(JSON.stringify(r));
    else console.log(r.conflict ? `Conflict merging ${r.conflict.branch} into ${r.branch}: ${r.conflict.files.join(', ')}. Merged before it: ${r.merged.join(', ') || 'none'}.`
      : r.failed ? `Merging ${r.failed.branch} into ${r.branch} failed without a conflict (worktree ${r.worktree}); git said:\n${r.failed.error}\nMerged before it: ${r.merged.join(', ') || 'none'}.`
        : `${r.branch} (worktree ${r.worktree}) has ${r.merged.length} block branch(es) merged${r.alreadyMerged ? `; already merged before (branch removed): ${r.alreadyMerged.join(', ')}` : ''}.`);
    process.exit(r.conflict || r.failed ? 1 : 0);
  } catch (e) { console.error(e.message); process.exit(1); }
}
