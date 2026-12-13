#!/usr/bin/env node
// Stop and SubagentStop: run the affected checks on changed files; block the stop while they fail.
import { readInput, block, tail, agentName, bumpCounter, resetCounter } from '../lib/hookio.mjs';
import { loadConfig, configFor } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { sh, changedFiles, shellQuote } from '../lib/run.mjs';

const READ_ONLY = ['reviewer', 'researcher', 'Explore', 'Plan'];
const input = readInput();
const cwd = input.cwd || process.cwd();
if (READ_ONLY.includes(agentName(input))) process.exit(0);

const { root, configured, config } = loadConfig(cwd);
if (!configured) process.exit(0);
const files = changedFiles(root, config.gitHost?.baseBranch || 'main').filter((f) => !f.startsWith('.zero-friction/') && !f.startsWith('.claude/') && !f.endsWith('.md'));
// Markdown (specs, ADRs, AGENTS.md, usage skills) is not what build and test checks guard; setup writes only docs and must not trip them.
if (!files.length) process.exit(0);

// Each changed file runs the affected checks of its project (a project's own list, or the top-level one).
// The same command for several projects runs once with all their files.
const groups = new Map();
for (const f of files) for (const cmd of configFor(config, f, matches).commands.affectedChecks) {
  if (!groups.has(cmd)) groups.set(cmd, []);
  groups.get(cmd).push(f);
}
if (!groups.size) process.exit(0);

const key = `${input.session_id || 'nosession'}-${input.agent_id || 'main'}`;
const failures = [];
for (const [cmd, own] of groups) {
  const r = sh(cmd.replaceAll('{files}', own.map(shellQuote).join(' ')), root, 300000);
  if (!r.ok) failures.push(`$ ${cmd.replaceAll('{files}', own.join(' '))}\n${tail(r.output, 2500)}`);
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
