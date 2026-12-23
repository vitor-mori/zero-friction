#!/usr/bin/env node
// Branch-only mode: squash-merges a delivery branch into the base. Without --confirm it only prints the plan.
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { git, tryGit } from '../lib/run.mjs';
import { worktreeOfBranch } from '../lib/worktrees.mjs';

export function integrate(root, branch, base, message, confirm) {
  if (!tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], root)) throw new Error(`Branch ${branch} not found`);
  const ahead = Number(tryGit(['rev-list', '--count', `${base}..${branch}`], root) || 0);
  const behind = Number(tryGit(['rev-list', '--count', `${branch}..${base}`], root) || 0);
  const files = (tryGit(['diff', '--name-only', `${base}...${branch}`], root) || '').split('\n').filter(Boolean);
  const planned = { branch, base, ahead, behind, files, message: message || `Deliver ${branch.replace(/^delivery\//, '')}` };
  if (!confirm) return { ...planned, done: false };
  if (tryGit(['status', '--porcelain', '--untracked-files=no'], root)) throw new Error('Uncommitted changes in the main checkout.');
  if (!ahead) throw new Error(`${branch} has nothing that ${base} lacks.`);
  const original = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], root);
  git(['checkout', '-q', base], root);
  try {
    git(['merge', '--squash', '-q', branch], root);
    git(['commit', '-q', '-m', planned.message], root);
  } catch (e) {
    tryGit(['reset', '-q', '--hard', 'HEAD'], root);
    if (original) tryGit(['checkout', '-q', original], root);
    throw new Error(`Squash merge failed (rebase ${branch} on ${base} first): ${e.message.split('\n')[0]}`);
  }
  // assemble-delivery leaves the branch checked out in its worktree, which blocks deleting it.
  const id = branch.replace(/^delivery\//, '');
  const wt = worktreeOfBranch(root, branch) || path.join(root, '.claude', 'worktrees', `delivery-${id}`);
  tryGit(['worktree', 'remove', '--force', wt], root);
  tryGit(['branch', '-D', branch], root);
  const branchDeleted = !tryGit(['branch', '--list', branch], root);
  return { ...planned, done: true, commit: git(['rev-parse', '--short', 'HEAD'], root), branchDeleted };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'confirm']);
  const { root, config } = loadConfig();
  if (!_[0]) { console.error('Usage: integrate.mjs <branch> [--base main] [--message "..."] [--confirm]'); process.exit(2); }
  try {
    const r = integrate(root, _[0], flags.base || config.gitHost?.baseBranch || 'main', typeof flags.message === 'string' ? flags.message : '', !!flags.confirm);
    if (flags.json) console.log(JSON.stringify(r));
    else if (r.done) console.log(`Squash-merged ${r.branch} into ${r.base} as ${r.commit}.${r.branchDeleted ? '' : ` ${r.branch} was not deleted; delete it by hand.`}`);
    else console.log(`Would squash-merge ${r.branch} into ${r.base}: ${r.ahead} commit(s), ${r.files.length} file(s)${r.behind ? `, ${r.behind} commit(s) behind the base` : ''}. Run again with --confirm after the person's OK.`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
