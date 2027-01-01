#!/usr/bin/env node
// Branch, worktree and open delivery of a checkout, and the effort Claude Code's settings hold, for the lines the mods
// draw: reads .git, the plan files and the effort keys of the settings files, runs one git command at most, asks nothing of the network. The delivery is the one touched last in this checkout.
// Usage: node scripts/mods/facts.mjs [--json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot, deliveriesDir } from '../lib/config.mjs';
import { currentBranch } from '../lib/branch-start.mjs';
import { linkedWorktreeOf } from '../lib/worktree-paths.mjs';
import { listDeliveries } from '../lib/delivery.mjs';

// The user's settings, then the project's, then the project's local ones: the later file wins.
export function effort(root, env = process.env) {
  const out = { env: env.CLAUDE_CODE_EFFORT_LEVEL || null, all: null, byModel: {} };
  const user = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  for (const f of [path.join(user, 'settings.json'), path.join(root, '.claude', 'settings.json'), path.join(root, '.claude', 'settings.local.json')]) {
    let s; try { s = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
    if (s?.effortLevel) out.all = s.effortLevel;
    for (const [m, v] of Object.entries(s?.modelSettings || {})) if (v?.effortLevel) out.byModel[m] = v.effortLevel;
  }
  return out;
}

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
  const root = findProjectRoot();
  const f = { ...facts(root), effort: effort(root) };
  if (flags.json) console.log(JSON.stringify(f));
  else {
    console.log(f.branch ? `Branch ${f.branch}${f.worktree ? ` in worktree ${f.worktree}` : ''}.` : 'No branch.');
    console.log(f.delivery ? `Delivery ${f.delivery.id} ${f.delivery.title}: ${f.delivery.done}/${f.delivery.total} items.` : 'No open deliveries.');
  }
}
