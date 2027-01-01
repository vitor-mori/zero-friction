#!/usr/bin/env node
// Branch, worktree and open delivery of a checkout, for the line the mods draw: reads .git and the plan files, runs
// one git command at most, asks nothing of the network. The delivery is the one touched last in this checkout.
// Usage: node scripts/mods/facts.mjs [--json]
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot, deliveriesDir } from '../lib/config.mjs';
import { currentBranch } from '../lib/branch-start.mjs';
import { linkedWorktreeOf } from '../lib/worktree-paths.mjs';
import { listDeliveries } from '../lib/delivery.mjs';

export function facts(root) {
  const wt = linkedWorktreeOf(root);
  const open = listDeliveries(deliveriesDir(root)).sort((a, b) => b.mtime - a.mtime);
  const d = open[0];
  return {
    branch: currentBranch(root) || null,
    worktree: wt ? path.basename(wt) : null,
    delivery: d ? { id: d.id, title: d.title, done: d.items.done, total: d.items.total, pendingDecisions: d.pending.length, next: d.state['Next step'] || '', more: open.length - 1 } : null,
  };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const f = facts(findProjectRoot());
  if (flags.json) console.log(JSON.stringify(f));
  else {
    console.log(f.branch ? `Branch ${f.branch}${f.worktree ? ` in worktree ${f.worktree}` : ''}.` : 'No branch.');
    console.log(f.delivery ? `Delivery ${f.delivery.id} ${f.delivery.title}: ${f.delivery.done}/${f.delivery.total} items.` : 'No open deliveries.');
  }
}
