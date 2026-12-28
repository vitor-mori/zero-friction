#!/usr/bin/env node
// Rewrites the "State" section of plan.md from the block files.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, deliveryDir } from '../lib/config.mjs';
import { readDelivery, pullBlocksFromWorktrees, lf } from '../lib/delivery.mjs';

export function mergeStates(dir) {
  const d = readDelivery(dir);
  if (!fs.existsSync(path.join(dir, 'plan.md'))) throw new Error(`No plan.md in ${dir}`);
  const summary = d.blocks.map((b) => `${b.name} (${b.status}): ${b.summary}`).join(' ');
  const decisions = d.blocks.filter((b) => b.pendingDecisions).map((b) => `- ${b.name}: ${b.pendingDecisions.replace(/\n/g, ' ')}`);
  const next = d.blocks.filter((b) => b.status !== 'done').map((b) => `${b.name}: ${b.nextStep}`);
  let state = [
    '## State (updated at every stop)', '',
    `Summary: ${summary || 'not started'}`,
    `Pending decisions: ${decisions.length ? '\n' + decisions.join('\n') : 'none'}`,
    `Next step: ${next.length ? next.join('; ') : 'deliver: checks, PR, close the plan'}`,
    `Public API changed: ${d.blocks.filter((b) => b.publicApiChanged).map((b) => `${b.name}: ${b.publicApi.replace(/^yes:?\s*/i, '')}`).join('; ') || 'no'}`, '',
  ].join('\n');
  // Read as \n and written back with the line ends the file had (git's autocrlf gives \r\n on Windows).
  const raw = fs.readFileSync(path.join(dir, 'plan.md'), 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const plan = lf(raw);
  const idx = plan.search(/^## State/m);
  // Lines the blocks do not hold stay: what the person said they cannot check, the final review, and what the
  // session cannot do here (ready.mjs blocked).
  if (idx >= 0) {
    const old = plan.slice(idx).split(/\n(?=## )/)[0];
    const kept = old.split('\n').filter((l) => /^(Limits|Reviewed|Blocked here):/.test(l));
    if (kept.length) state = `${state.replace(/\n$/, '')}\n${kept.join('\n')}\n`;
  }
  let rest = '';
  if (idx >= 0) { const after = plan.slice(idx + 1); const n = after.search(/^## /m); rest = n >= 0 ? '\n' + after.slice(n) : ''; }
  const next2 = (idx >= 0 ? plan.slice(0, idx) : plan.trimEnd() + '\n\n') + state + rest;
  fs.writeFileSync(path.join(dir, 'plan.md'), eol === '\n' ? next2 : next2.replace(/\n/g, eol));
  return { id: d.id, blocks: d.blocks.length, pendingDecisions: decisions.length };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  if (!_[0]) { console.error('Usage: merge-block-states.mjs <id>'); process.exit(2); }
  const { root, config } = loadConfig();
  try {
    const dir = deliveryDir(root, _[0]);
    pullBlocksFromWorktrees(root, dir);
    const r = mergeStates(dir);
    console.log(flags.json ? JSON.stringify(r) : `State of ${r.id} updated from ${r.blocks} block(s); ${r.pendingDecisions} pending decision(s).`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
