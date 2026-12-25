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
import { sessionBase, agentWrites, markAgentStopped, runningAgentWrites } from '../scripts/lib/session-work.mjs';
import { runChangedLines, describeFindings } from '../scripts/checks/changed-lines.mjs';
import { classify, saveLastFailure } from '../scripts/checks/known-failures.mjs';
import { records } from '../scripts/delivery/records.mjs';
import { reachedGates, describeGate } from '../scripts/checks/gates.mjs';

const READ_ONLY = ['reviewer', 'researcher', 'Explore', 'Plan'];
const input = readInput();
const cwd = input.cwd || process.cwd();
if (READ_ONLY.includes(agentName(input))) process.exit(0);

// An invalid config is reported by SessionStart and config.mjs validate; this hook stays out of the way.
let loaded;
try { loaded = loadConfig(cwd); } catch { process.exit(0); }
const { root, configured, config } = loaded;
if (!configured) process.exit(0);
// Counted from where this session started when that is later than the branch's own start, so a branch with no
// recorded start (an issue branch made by hand) does not bring in everything since the default branch.
const sessionId = input.session_id;
const agentId = input.agent_id || null;
const gateBase = sessionBase(root, sessionId, ownBase(root, config));
let files = changedFiles(root, config.gitHost?.baseBranch || 'main', gateBase).filter((f) => !f.startsWith('.zero-friction/') && !f.startsWith('.claude/') && !f.endsWith('.md') && fs.existsSync(path.join(root, f)));
// Deleted files are left out: checks like eslint or tsc fail on a path that is gone.
// Markdown (specs, ADRs, AGENTS.md, usage skills) is not what build and test checks guard; setup writes only docs and must not trip them.
// A subagent answers for the files it wrote (when it wrote any with the edit tools), not for another agent's in the
// same checkout; the session leaves out the files of its agents still running, which their own stop checks.
if (agentId) {
  markAgentStopped(sessionId, agentId);
  const mine = agentWrites(sessionId, agentId);
  if (mine.size) files = files.filter((f) => mine.has(path.resolve(root, f)));
} else {
  const held = new Set(runningAgentWrites(sessionId).flatMap((a) => [...a.files]));
  if (held.size) files = files.filter((f) => !held.has(path.resolve(root, f)));
}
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
    block(`This worktree did not start where the plugin wanted: ${slot.note}. Say it in your report in one line, so the person knows the branch may sit on an old base. Then end with one line about it; do not resend your report or repeat a question.`);
  } catch {}
}

// Repetition is a fact to act on, not a failure: each pair of files stops the turn at most once per session, so a
// new finding does not bring back the ones already shown.
function reuseCheck() {
  let r;
  try { r = scan(root, config); } catch { return; }
  if (!r.hits.length && !r.text) return;
  const pairId = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
  const hits = r.hits.filter((h) => bumpCounter('reuse', `${key}-${pairId([h.file, h.other.file].sort().join('|'))}`) === 1);
  const text = r.text && bumpCounter('reuse', `${key}-${pairId(r.text)}`) === 1 ? r.text : '';
  if (!hits.length && !text) return;
  r = { ...r, hits, text };
  block(`Repeated code in what you changed (this note shows once and does not block again):\n${describe(r)}\n\nUse what already exists, or extract it when the copies change for the same reason (on the third copy, or the second when the block is long). When they change for different reasons, keep them apart and say so in your report in one line ("Reuse: kept <a> and <b> apart because ..."). Then end with one line about it; do not resend your report or repeat a question.`);
}

// The records a change owes (records.mjs), once the checks pass, for the session itself: a session that went
// straight to the code (a tuning-pipelines change to nx.json and the pipeline, with no plan or review) still hears
// what the change owes. Each missing record stops the turn once per session.
function recordsCheck() {
  if (agentId) return;
  let r;
  try { r = records(root, config, { base: gateBase }); } catch { return; }
  const missing = r.items.filter((i) => i.status === 'missing' && bumpCounter('records', `${key}-${crypto.createHash('sha1').update(`${i.kind}|${i.file}|${i.project}`).digest('hex').slice(0, 12)}`) === 1);
  if (!missing.length) return;
  const lines = missing.slice(0, 8).map((i) => `- ${i.kind}: ${i.file}${i.project && i.project !== '(workspace)' ? ` [${i.project}]` : ''}: ${i.why}`);
  if (missing.length > 8) lines.push(`- and ${missing.length - 8} more (records.mjs lists them)`);
  block(`This change owes records it does not have yet (this note shows once and does not block again):\n${lines.join('\n')}\n\nWrite each one now (writing-specs, recording-decisions, writing-changelogs, authoring-skills), or say in your report, in one line each, why this change does not need it. A decision record nobody asked for waits for the person's yes. Then end with one line about it; do not resend your report or repeat a question.`);
}

// A step a decision record or spec requires for these paths (config gates), named before anything is committed or
// pushed: once per gate and session, for the session itself; push.mjs then holds the push until it is done.
function gatesCheck() {
  if (agentId) return;
  let open = [];
  try { open = reachedGates(root, config, { base: gateBase }).filter((g) => !g.done && bumpCounter('gate-step', `${key}-${g.name}`) === 1); } catch { return; }
  if (!open.length) return;
  block(`This change reaches a step the project requires (this note shows once):\n${open.map((g) => `- ${describeGate(g)}`).join('\n')}\n\nDo the step, or ask the person before you commit or push; record it with \`node "${PLUGIN}/scripts/checks/gates.mjs" done <name> --by "<who agreed>"\` only after their yes. End with one line about it; do not resend your report.`);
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
  block(`The checks fail only with failures the person accepted as outside this work (this note shows once and does not block again):\n${list}\n\nSay in your report, in one line, that they still fail and are handled apart. Do not try to fix them here. Then end with one line about it; do not resend your report or repeat a question.`);
}
// Rules held only on the lines the work added or changed (commands.changedLines), after the full checks pass.
if (!failures.length) {
  try {
    const cl = runChangedLines(root, config);
    if (cl.findings.length || cl.errors.length) failures.push(tail(describeFindings(cl), 2500));
  } catch {}
}
if (!failures.length) { resetCounter('gate', key); startNote(); knownNote(); gatesCheck(); reuseCheck(); recordsCheck(); process.exit(0); }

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
block(`Checks failed on the files you changed (attempt ${attempt} of ${max}). Fix the cause; do not disable the check.\n\nYour change touches: ${touched.join(', ')}. If a failure is in a project outside that list, find out first whether your change caused it (a shared config file you edited, a dependency) or it fails the same way without your change (\`node "${PLUGIN}/scripts/checks/on-base.mjs" "<command>"\` runs it on the base; that the line also exists there is no proof), for example only in this checkout (a build output or cache the main checkout has). Fix what your change caused. Do not edit a project you were not asked to change only to make the check pass: leave it, say in the report what fails and why, and ask the person; after ${max} attempts the gate lets the turn end. If the person then decides it stays out of this work, record their decision with \`node "${PLUGIN}/scripts/checks/known-failures.mjs" add --reason "<their reason>" --by "<who decided>"\` (only after their yes, never on your own): the gate then accepts exactly those error lines for 14 days and still blocks any new one.${lapsed.length ? `\n\nA known failure accepted earlier has expired: ${[...new Set(lapsed.map((l) => `${l.id} (${l.reason}, until ${l.expires})`))].join('; ')}. Ask the person whether to renew it or fix it.` : ''}\n\n${failures.join('\n\n')}`);
