#!/usr/bin/env node
// Builds branch delivery/<id> in its own worktree (<worktree.dir>/delivery-<id>) and merges each block branch into it.
// The main checkout is never switched.
// --prepare (no --branches needed): creates the delivery branch and worktree when missing and makes it the base the
// next worktrees start from (worktree-base.mjs), so each block's worktree is built on the delivery branch with the
// blocks merged so far. close-plan.mjs clears that base.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { loadConfig, gitRoot } from '../lib/config.mjs';
import { git, tryGit } from '../lib/run.mjs';
import { validId } from '../lib/delivery.mjs';
import { writeSlot, worktreeOfBranch } from '../lib/worktrees.mjs';
import { worktreesDir } from '../lib/worktree-paths.mjs';
import { setBase } from '../lib/worktree-base.mjs';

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
    try { writeSlot(root, wt, config); } catch { /* ports are a convenience here */ }
  }
  if (prepare) setBase(root, target, { by: `delivery ${id}` });
  const merged = []; let conflict = null;
  for (const b of branches) {
    if (!tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${b}`], root)) throw new Error(`Branch ${b} not found`);
    try { git(['merge', '--no-ff', '-q', '-m', `Merge block ${b} into ${target}`, b], wt); merged.push(b); }
    catch {
      const files = (tryGit(['diff', '--name-only', '--diff-filter=U'], wt) || '').split('\n').filter(Boolean);
      tryGit(['merge', '--abort'], wt);
      conflict = { branch: b, files }; break;
    }
  }
  return { branch: target, worktree: wt, merged, conflict };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'prepare']);
  const { config } = loadConfig();
  const branches = list(flags.branches);
  if (!_[0] || (!branches.length && !flags.prepare)) { console.error('Usage: assemble-delivery.mjs <id> (--branches a,b | --prepare) [--base main]'); process.exit(2); }
  try {
    const r = assemble(process.cwd(), _[0], branches, flags.base || config.gitHost?.baseBranch || 'main', { prepare: !!flags.prepare });
    if (flags.json) console.log(JSON.stringify(r));
    else console.log(r.conflict ? `Conflict merging ${r.conflict.branch} into ${r.branch}: ${r.conflict.files.join(', ')}. Merged before it: ${r.merged.join(', ') || 'none'}.` : `${r.branch} (worktree ${r.worktree}) has ${r.merged.length} block branch(es) merged.`);
    process.exit(r.conflict ? 1 : 0);
  } catch (e) { console.error(e.message); process.exit(1); }
}
