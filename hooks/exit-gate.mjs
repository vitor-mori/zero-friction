#!/usr/bin/env node
// Stop and SubagentStop: run the affected checks on changed files; block the stop while they fail.
// When they pass, scan the change for repeated code and stop once per new finding with where it repeats.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readInput, block, tail, agentName, bumpCounter, resetCounter } from '../scripts/lib/hookio.mjs';
import { scan, describe } from '../scripts/reuse/reuse-scan.mjs';
import { loadConfig, configFor, PLUGIN_ROOT as PLUGIN } from '../scripts/lib/config.mjs';
import { matches } from '../scripts/lib/glob.mjs';
import { sh, changedFiles, shellQuote } from '../scripts/lib/run.mjs';
import { ownBase } from '../scripts/lib/branch-start.mjs';
import { runChangedLines, describeFindings } from '../scripts/checks/changed-lines.mjs';
import { classify, saveLastFailure } from '../scripts/checks/known-failures.mjs';

const READ_ONLY = ['reviewer', 'researcher', 'Explore', 'Plan'];
const input = readInput();
const cwd = input.cwd || process.cwd();
if (READ_ONLY.includes(agentName(input))) process.exit(0);

// An invalid config is reported by SessionStart and config.mjs validate; this hook stays out of the way.
let loaded;
try { loaded = loadConfig(cwd); } catch { process.exit(0); }
const { root, configured, config } = loaded;
if (!configured) process.exit(0);
const files = changedFiles(root, config.gitHost?.baseBranch || 'main', ownBase(root, config)).filter((f) => !f.startsWith('.zero-friction/') && !f.startsWith('.claude/') && !f.endsWith('.md') && fs.existsSync(path.join(root, f)));
// Deleted files are left out: checks like eslint or tsc fail on a path that is gone.
// Markdown (specs, ADRs, AGENTS.md, usage skills) is not what build and test checks guard; setup writes only docs and must not trip them.
if (!files.length) process.exit(0);

// Each changed file runs the affected checks of its project (a project's own list, or the top-level one).
// The same command for several projects runs once with all their files.
const groups = new Map();
for (const f of files) for (const cmd of configFor(config, f, matches).commands.affectedChecks) {
  if (!groups.has(cmd)) groups.set(cmd, []);
  groups.get(cmd).push(f);
}
const key = `${input.session_id || 'nosession'}-${input.agent_id || 'main'}`;

// A worktree that could not start from the remote (no network, an SSH key refused) says so once: the agent's
// report then tells the person the work may sit on an old base.
function startNote() {
  try {
    const slot = JSON.parse(fs.readFileSync(path.join(root, '.zf-slot'), 'utf8'));
    if (!slot.note || bumpCounter('start-note', `${key}-${slot.note}`) > 1) return;
    block(`This worktree did not start where the plugin wanted: ${slot.note}. Say it in your report in one line, so the person knows the branch may sit on an old base. Then finish as you would.`);
  } catch {}
}

// Repetition is a fact to act on, not a failure: the same finding stops the turn at most once.
function reuseCheck() {
  let r;
  try { r = scan(root, config); } catch { return; }
  if (!r.hits.length && !r.text) return;
  const id = crypto.createHash('sha1').update(r.hits.map((h) => `${h.file}|${h.other.file}`).sort().join(',') + (r.text || '')).digest('hex').slice(0, 12);
  if (bumpCounter('reuse', `${key}-${id}`) > 1) return;
  block(`Repeated code in what you changed (this note shows once and does not block again):\n${describe(r)}\n\nUse what already exists, or extract it when the copies change for the same reason (on the third copy, or the second when the block is long). When they change for different reasons, keep them apart and say so in your report in one line ("Reuse: kept <a> and <b> apart because ..."). Then finish as you would.`);
}

const failures = [];
const raw = [];
const accepted = [];
const lapsed = [];
for (const [cmd, own] of groups) {
  const r = sh(cmd.replaceAll('{files}', own.map(shellQuote).join(' ')), root, 300000);
  if (r.ok) continue;
  // A failure the person accepted as outside the delivery (known-failures.mjs) passes only while every error line
  // the check prints is one they accepted; any other line, in any project, still blocks.
  let k = null;
  try { k = classify(root, cmd, r.output); } catch {}
  if (k && !k.unknown.length) { accepted.push(...k.matched); continue; }
  if (k) lapsed.push(...k.stale);
  raw.push({ check: cmd, output: r.output });
  failures.push(`$ ${cmd.replaceAll('{files}', own.join(' '))}\n${tail(r.output, 2500)}`);
}
try { if (raw.length) saveLastFailure(root, raw); } catch {}

// Known failures still failing are named once per session, so the report says the check is not clean.
function knownNote() {
  const ids = [...new Set(accepted.map((a) => a.id))].sort();
  if (!ids.length || bumpCounter('known', `${key}-${ids.join('-')}`) > 1) return;
  const list = [...new Map(accepted.map((a) => [a.id, a])).values()].map((a) => `- ${a.id}: ${a.reason} (accepted ${a.since}${a.by ? ` by ${a.by}` : ''}, until ${a.expires})`).join('\n');
  block(`The checks fail only with failures the person accepted as outside this work (this note shows once and does not block again):\n${list}\n\nSay in your report, in one line, that they still fail and are handled apart. Do not try to fix them here. Then finish as you would.`);
}
// Rules held only on the lines the work added or changed (commands.changedLines), after the full checks pass.
if (!failures.length) {
  try {
    const cl = runChangedLines(root, config);
    if (cl.findings.length || cl.errors.length) failures.push(tail(describeFindings(cl), 2500));
  } catch {}
}
if (!failures.length) { resetCounter('gate', key); startNote(); knownNote(); reuseCheck(); process.exit(0); }

const attempt = bumpCounter('gate', key);
const max = config.maxGateAttempts ?? 3;
if (attempt > max) {
  resetCounter('gate', key);
  process.stderr.write(`zero-friction: checks still failing after ${max} attempts; stopping anyway. Say so in your report.\n`);
  process.exit(0);
}
// A failure outside what the change touches (a shared file such as nx.json widened what the check reaches, or this
// checkout lacks a build output the main one has) is not a reason to edit another project: two sessions once removed
// a tool's tsconfig reference to pass this gate. Name the projects the change touches, so the session can tell.
const touched = [...new Set(files.map((f) => configFor(config, f, matches).project?.name || '(workspace)'))].sort();
block(`Checks failed on the files you changed (attempt ${attempt} of ${max}). Fix the cause; do not disable the check.\n\nYour change touches: ${touched.join(', ')}. If a failure is in a project outside that list, find out first whether your change caused it (a shared config file you edited, a dependency) or it fails the same way without your change, for example only in this checkout (a build output or cache the main checkout has). Fix what your change caused. Do not edit a project you were not asked to change only to make the check pass: leave it, say in the report what fails and why, and ask the person; after ${max} attempts the gate lets the turn end. If the person then decides it stays out of this work, record their decision with \`node "${PLUGIN}/scripts/checks/known-failures.mjs" add --reason "<their reason>" --by "<who decided>"\` (only after their yes, never on your own): the gate then accepts exactly those error lines for 14 days and still blocks any new one.${lapsed.length ? `\n\nA known failure accepted earlier has expired: ${[...new Set(lapsed.map((l) => `${l.id} (${l.reason}, until ${l.expires})`))].join('; ')}. Ask the person whether to renew it or fix it.` : ''}\n\n${failures.join('\n\n')}`);
