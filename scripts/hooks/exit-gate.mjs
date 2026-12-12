#!/usr/bin/env node
// Stop and SubagentStop: run the affected checks on changed files; block the stop while they fail.
import { readInput, block, tail, agentName, bumpCounter, resetCounter } from '../lib/hookio.mjs';
import { loadConfig } from '../lib/config.mjs';
import { sh, changedFiles, shellQuote } from '../lib/run.mjs';

const READ_ONLY = ['reviewer', 'researcher', 'Explore', 'Plan'];
const input = readInput();
const cwd = input.cwd || process.cwd();
if (READ_ONLY.includes(agentName(input))) process.exit(0);

const { root, configured, config } = loadConfig(cwd);
if (!configured) process.exit(0);
const checks = config.commands.affectedChecks || [];
if (!checks.length) process.exit(0);

const files = changedFiles(root).filter((f) => !f.startsWith('.zero-friction/') && !f.startsWith('.claude/'));
if (!files.length) process.exit(0);

const key = `${input.session_id || 'nosession'}-${input.agent_id || 'main'}`;
const failures = [];
for (const cmd of checks) {
  const r = sh(cmd.replaceAll('{files}', files.map(shellQuote).join(' ')), root, 300000);
  if (!r.ok) failures.push(`$ ${cmd.replaceAll('{files}', files.join(' '))}\n${tail(r.output, 2500)}`);
}
if (!failures.length) { resetCounter('gate', key); process.exit(0); }

const attempt = bumpCounter('gate', key);
const max = config.maxGateAttempts ?? 3;
if (attempt > max) {
  resetCounter('gate', key);
  process.stderr.write(`zero-friction: checks still failing after ${max} attempts; stopping anyway. Say so in your report.\n`);
  process.exit(0);
}
block(`Checks failed on the files you changed (attempt ${attempt} of ${max}). Fix the cause; do not disable the check.\n\n${failures.join('\n\n')}`);
