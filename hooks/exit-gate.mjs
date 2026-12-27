#!/usr/bin/env node
// Stop and SubagentStop: run the affected checks on changed files; block the stop while they fail.
// When they pass, scan the change for repeated code and stop once per new finding with where it repeats.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readInput, block, deny, out, tail, agentName, bumpCounter, resetCounter, readState, writeState, pathKey, READ_ONLY_AGENTS, READ_ONLY_BUILTIN } from '../scripts/lib/hookio.mjs';
import { scan, describe } from '../scripts/reuse/reuse-scan.mjs';
import { loadConfig, configFor, PLUGIN_ROOT as PLUGIN } from '../scripts/lib/config.mjs';
import { matches } from '../scripts/lib/glob.mjs';
import { sh, changedFiles, shellQuote, tryGit } from '../scripts/lib/run.mjs';
import { ownBase } from '../scripts/lib/branch-start.mjs';
import { sessionBase, agentWrites, markAgentStopped, runningAgentWrites } from '../scripts/lib/session-work.mjs';
import { runChangedLines, describeFindings } from '../scripts/checks/changed-lines.mjs';
import { affectedGroups } from '../scripts/checks/affected.mjs';
import { classify, saveLastFailure } from '../scripts/checks/known-failures.mjs';
import { records } from '../scripts/delivery/records.mjs';
import { reachedGates, describeGate } from '../scripts/checks/gates.mjs';
import { newUnits } from '../scripts/checks/new-units.mjs';
import { readiness, describeReadiness } from '../scripts/delivery/ready.mjs';
import { listDeliveries } from '../scripts/lib/delivery.mjs';
import { DELIVERIES } from '../scripts/lib/config.mjs';
import { finishedWorktrees } from '../scripts/lib/worktrees.mjs';
import { reinvented, newComponents } from '../scripts/checks/reinvented.mjs';
import { fullCheckItems, fullCheckStatus, workingChanges, untrackedFiles, untrackedNote } from '../scripts/checks/full-check.mjs';
import { linkedWorktreeOf, samePath } from '../scripts/lib/worktree-paths.mjs';

const input = readInput();
const cwd = input.cwd || process.cwd();
if ([...READ_ONLY_AGENTS, ...READ_ONLY_BUILTIN].includes(agentName(input))) process.exit(0);
// Claude Code 2.1.354 and later: a stop hook can no longer hold back a subagent's StructuredOutput call, which is how
// every run-delivery agent returns its report. So for the implementer the same gate also runs as a PreToolUse hook on
// that call, and answers with a denial instead of a block. Other agents and tools pass.
const beforeReport = input.hook_event_name === 'PreToolUse';
if (beforeReport && (input.tool_name !== 'StructuredOutput' || agentName(input) !== 'implementer')) process.exit(0);
const stop = (reason) => (beforeReport ? deny(reason) : block(reason));
// The main session stopping while a run-delivery workflow is still running (Stop input's background_tasks, Claude
// Code 2.1.345 and later): the workflow's agents work in their own worktrees and its check and review are still to
// come, so the stop is let through with a note instead of a block.
if (!input.agent_id && !beforeReport && runningDelivery(input.background_tasks)) {
  if (bumpCounter('delivery-running', input.session_id || 'nosession') === 1) out({ systemMessage: 'zero-friction: a run-delivery workflow is still running; the exit checks run on the session\'s next stop after it returns.' });
  process.exit(0);
}
function runningDelivery(tasks) {
  return Array.isArray(tasks) && tasks.some((t) => t && t.type === 'workflow' && /run-delivery/.test(`${t.name || ''} ${t.description || ''}`) && !/^(completed|done|failed|killed|stopped|cancell?ed)$/i.test(t.status || ''));
}

// An invalid config is reported by SessionStart and config.mjs validate; this hook stays out of the way.
let loaded;
try { loaded = loadConfig(cwd); } catch { process.exit(0); }
const { root, configured, config } = loaded;
if (!configured) process.exit(0);
// Counted from where this session started when that is later than the branch's own start, so a branch with no
// recorded start (an issue branch made by hand) does not bring in everything since the default branch.
const sessionId = input.session_id;
const agentId = input.agent_id || null;
const key = `${input.session_id || 'nosession'}-${input.agent_id || 'main'}`;
const gateBase = sessionBase(root, sessionId, ownBase(root, config));
const changed = changedFiles(root, config.gitHost?.baseBranch || 'main', gateBase);
let files = changed.filter((f) => !f.startsWith('.zero-friction/') && !f.startsWith('.claude/') && !f.endsWith('.md') && fs.existsSync(path.join(root, f)));
// Deleted files are left out: checks like eslint or tsc fail on a path that is gone.
// Markdown (specs, ADRs, AGENTS.md, usage skills) is not what build and test checks guard; setup writes only docs and must not trip them.
// A subagent answers for the files it wrote with the edit tools, not for another agent's in the same checkout. One
// that wrote none answers for nothing, unless it runs in a linked worktree of its own (an implementer that edited
// by shell): a subagent that only read was blocked three times over every change of the checkout. The session leaves
// out the files of its agents still running, which their own stop checks.
const sessionRoot = readState('session-start', sessionId || 'nosession')?.root;
const ownWorktree = !!linkedWorktreeOf(root) && (agentName(input) === 'implementer' || (sessionRoot && pathKey(sessionRoot) !== pathKey(root)));
if (agentId) {
  if (!beforeReport) markAgentStopped(sessionId, agentId);
  const mine = agentWrites(sessionId, agentId);
  if (mine.size) files = files.filter((f) => mine.has(pathKey(path.resolve(root, f))));
  else if (!ownWorktree) files = [];
} else {
  const held = new Set(runningAgentWrites(sessionId).flatMap((a) => [...a.files]));
  if (held.size) files = files.filter((f) => !held.has(pathKey(path.resolve(root, f))));
}
// The PreToolUse run before an implementer's report passed on this very tree: its stop does not run the checks again.
const tree = () => crypto.createHash('sha1').update(`${tryGit(['rev-parse', 'HEAD'], root)}|${tryGit(['diff', 'HEAD'], root)}|${tryGit(['ls-files', '--others', '--exclude-standard'], root)}`).digest('hex');
if (agentId && !beforeReport && readState('report-gate-passed', key, '') === tree()) process.exit(0);
// Worktrees whose work already landed in their base (integrated, merged, folded into its commit) and that nothing
// keeps: named once per worktree and session, so the session does not call the work done and leave them on the disk.
function finishedCheck() {
  if (agentId) return;
  // Reading every worktree takes a few git calls each, so only when a branch or the worktree list changed since the
  // last stop of this session.
  const refs = crypto.createHash('sha1').update(`${tryGit(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes'], root)}|${tryGit(['worktree', 'list', '--porcelain'], root)}`).digest('hex');
  if (readState('finished-wt-refs', key, '') === refs) return;
  writeState('finished-wt-refs', key, refs);
  let done = [];
  try { done = finishedWorktrees(root, config).filter((w) => !w.marked && bumpCounter('finished-wt', `${key}-${w.path}`) === 1); } catch { return; }
  if (!done.length) return;
  const here = linkedWorktreeOf(cwd);
  const lines = done.slice(0, 8).map((w) => `- ${path.basename(w.path)}${w.branch ? ` (${w.branch})` : ''}: its work is in ${w.landedIn || w.base}${here && samePath(here, w.path) ? '; this session runs in it, so finish marks it and a session start an hour or more later removes it' : ''}`);
  stop(`Worktrees whose work is already in their base are still on the disk (this note shows once per worktree):\n${lines.join('\n')}\n\nRemove each with \`node "${PLUGIN}/scripts/worktree/wt.mjs" finish <name>\` (it checks that nothing would be lost and deletes the local branch), or say in your report in one line why one stays. Then end with one line about it; do not resend your report or repeat a question.`);
}

// Only Markdown or plan files changed (a spec, a plan, a usage skill): no build or test check, but the records the
// change owes and the open delivery's readiness still apply.
if (!files.length) { commitCheck(); if (changed.some((f) => !f.startsWith('.zero-friction/'))) { recordsCheck(); readyCheck(); } fullCheckNote(); finishedCheck(); passed(); }
// The stop goes through. Before an implementer's report, the tree that passed is kept, so its stop does not run the
// checks a second time.
function passed() {
  if (beforeReport && agentId) writeState('report-gate-passed', key, tree());
  process.exit(0);
}

// Each changed file runs the affected checks of its project (a project's own list, or the top-level one).
// The same command for several projects runs once with all their files.
const groups = affectedGroups(config, files);

// A worktree that could not start from the remote (no network, an SSH key refused) says so once: the agent's
// report then tells the person the work may sit on an old base.
function startNote() {
  try {
    const slot = JSON.parse(fs.readFileSync(path.join(root, '.zf-slot'), 'utf8'));
    if (!slot.note || bumpCounter('start-note', `${key}-${slot.note}`) > 1) return;
    stop(`This worktree did not start where the plugin wanted: ${slot.note}. Say it in your report in one line, so the person knows the branch may sit on an old base. Then end with one line about it; do not resend your report or repeat a question.`);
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
  stop(`Repeated code in what you changed (this note shows once and does not block again):\n${describe(r)}\n\nUse what already exists, or extract it when the copies change for the same reason (on the third copy, or the second when the block is long). When they change for different reasons, keep them apart and say so in your report in one line ("Reuse: kept <a> and <b> apart because ..."). Then end with one line about it; do not resend your report or repeat a question.`);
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
  stop(`This change owes records it does not have yet (this note shows once and does not block again):\n${lines.join('\n')}\n\nWrite each one now (writing-specs, recording-decisions, writing-changelogs, authoring-skills), or say in your report, in one line each, why this change does not need it. A decision record nobody asked for waits for the person's yes. Then end with one line about it; do not resend your report or repeat a question.`);
}

// New files without a folder or test of their own, or over the project's line limit (checks/new-units.mjs): once per
// file and session, for the session and for the agent that wrote them.
function unitsCheck() {
  let r;
  try { r = newUnits(root, config, { base: gateBase }); } catch { return; }
  const mine = r.items.filter((i) => i.status === 'missing' && files.includes(i.file) && readState('units-shown', `${key}-${i.kind}-${i.file}`, 0) === 0).slice(0, 8);
  if (!mine.length) return;
  for (const i of mine) writeState('units-shown', `${key}-${i.kind}-${i.file}`, 1);
  stop(`New files that break the base rule "every new unit gets a folder of its own", or have no test, or pass the line limit (this note shows once per file):\n${mine.slice(0, 8).map((i) => `- ${i.kind}: ${i.file}: ${i.why}`).join('\n')}\n\nFix them now, or say in your report, in one line each, why one stays. Then end with one line about it; do not resend your report or repeat a question.`);
}

// An open delivery in this checkout that is not ready (delivery/ready.mjs): named once per delivery and session, so
// a report never calls it ready while its plan, review, records or evidence say otherwise.
function readyCheck() {
  if (agentId) return;
  let open = [];
  try { open = listDeliveries(path.join(root, DELIVERIES)); } catch { return; }
  for (const d of open) {
    let r;
    try { r = readiness(root, config, d.id, { dir: d.dir }); } catch { continue; }
    if (r.ready || bumpCounter('ready', `${key}-${d.id}`) > 1) continue;
    stop(`Delivery ${d.id} is not ready yet (this note shows once per delivery):\n${describeReadiness(r).split('\n').slice(1, 12).join('\n')}\n\nIf your report says it is ready (to test, to review, to merge), do these first and run \`node "${PLUGIN}/scripts/delivery/ready.mjs" ${d.id}\` until it exits 0, or report it as not ready with what is still open. Then end with one line about it; do not resend your report or repeat a question.`);
  }
}

// A step a decision record or spec requires for these paths (config gates), named before anything is committed or
// pushed: once per gate and session, for the session itself; push.mjs then holds the push until it is done.
function gatesCheck() {
  if (agentId) return;
  let open = [];
  try { open = reachedGates(root, config, { base: gateBase }).filter((g) => !g.done && bumpCounter('gate-step', `${key}-${g.name}`) === 1); } catch { return; }
  if (!open.length) return;
  stop(`This change reaches a step the project requires (this note shows once):\n${open.map((g) => `- ${describeGate(g)}`).join('\n')}\n\nDo the step, or ask the person before you commit or push; record it with \`node "${PLUGIN}/scripts/checks/gates.mjs" done <name> --by "<who agreed>"\` only after their yes. End with one line about it; do not resend your report.`);
}

// Classes named like one of the project's own components in a file that does not use it (checks/reinvented.mjs):
// once per file and component per session, for the session and for the agent that wrote them.
function reinventedCheck() {
  let r;
  try { r = reinvented(root, config, { base: gateBase, only: files }); } catch { return; }
  const mine = r.items.filter((i) => readState('reinvented-shown', `${key}-${i.file}-${i.component}`, 0) === 0).slice(0, 8);
  if (!mine.length) return;
  for (const i of mine) writeState('reinvented-shown', `${key}-${i.file}-${i.component}`, 1);
  stop(`What you added looks like a hand-made copy of a component the project already has (this note shows once per file and component):\n${mine.slice(0, 8).map((i) => `- ${i.file}:${i.line}: class "${i.token}" next to <${i.component}> (${i.declaredIn}), which this file does not use`).join('\n')}\n\nUse the component. When it does not cover what is needed, ask the person whether it should grow (a new input or variant), and do not copy it; a component from another repository of the same organization is an issue there (and a decision record here), an outside one a workaround and an issue. If the name only looks alike, say so in your report in one line. Then end with one line about it; do not resend your report or repeat a question.`);
}

// A component the change declares for the first time: once per component and session, with the project's other
// components, so it is kept only after comparing (a new "observation" component once duplicated the library's card).
function newComponentCheck() {
  let r;
  try { r = newComponents(root, config, { base: gateBase }); } catch { return; }
  // Counted only for the components the note shows, so a fifth one is named on the next stop.
  const mine = r.items.filter((i) => files.includes(i.file) && readState('new-component-shown', `${key}-${i.component}`, 0) === 0).slice(0, 4);
  if (!mine.length) return;
  for (const i of mine) writeState('new-component-shown', `${key}-${i.component}`, 1);
  stop(`The change adds a component (this note shows once per component):\n${mine.slice(0, 4).map((i) => `- <${i.component}> in ${i.file}`).join('\n')}\n\nBefore keeping it, compare it with the components the project already has${mine[0].compare.length ? ` (${mine[0].compare.slice(0, 40).join(', ')}${mine[0].compare.length > 40 ? ', …' : ''})` : ''}: when one covers the need with its inputs, variants or content (a card for a framed block of text), use it and remove the new one; when one almost covers it, ask the person whether it should grow (composing-screens, "Compose from what exists"). Keep the new component only when none fits, and say in your report in one line which one you compared and why it does not fit. Then end with one line about it; do not resend your report or repeat a question.`);
}

// Everything committed, commits made since the session (or the branch) started, and commands.fullCheck never passed on this tree: the work looks
// finished, so a report that calls it done, ready or with nothing pending has not run the full check (a session once
// said "nothing pending" and pushed without it). Once per tree and session, for the session itself.
function fullCheckNote() {
  if (agentId || !fullCheckItems(config).length) return;
  // The same changes full-check.mjs counts (workingChanges): tracked ones mean work under way, so no note; untracked
  // files alone keep the pass from being recorded too, so the note names them.
  const changes = workingChanges(root);
  if (changes === null || changes.some((l) => !l.startsWith('??'))) return;
  const untracked = untrackedNote(untrackedFiles(changes));
  if (!gateBase || !Number(tryGit(['rev-list', '--count', `${gateBase}..HEAD`], root) || 0)) return;
  // An open delivery here is named by readyCheck, which lists the full check too.
  try { if (listDeliveries(path.join(root, DELIVERIES)).length) return; } catch {}
  let s;
  try { s = fullCheckStatus(root); } catch { return; }
  // Once per session and branch: a test-first commit and its implementation are two trees of the same work.
  if (s.stamped || bumpCounter('full-check-note', `${key}-${s.branch}`) > 1) return;
  stop(`Everything is committed, but the full check (commands.fullCheck) has not passed on this tree (this note shows once per branch and session):\n\n${untracked ? `The ${untracked}; full-check.mjs records a pass only on a tree with none.\n\n` : ''}Before your report says the work is done, ready, pushed or has nothing pending, run \`node "${PLUGIN}/scripts/checks/full-check.mjs"\` and report each item by name. If you stop before it, say in the report that the full check has not run. Then end with one line about it; do not resend your report or repeat a question.`);
}

// An implementer that returns with its block not committed leaves the blocks that depend on it with no base (they
// start from its branch's commits): a session once copied patches between worktrees by hand. Once the checks pass,
// its stop is asked once to commit. A brief can forbid the commit, or the permissions deny it (a delivery staged with
// no commit): then the block hands its work over staged and says so. Work that is all staged is that hand-over and is
// let through, and the note never repeats, so an agent that cannot commit does not loop on it.
function commitCheck() {
  if (!agentId || agentName(input) !== 'implementer' || !linkedWorktreeOf(root)) return;
  const lines = (tryGit(['status', '--porcelain'], root) ?? '').split('\n').filter(Boolean).filter((l) => !/^[ MADRCUT?!]{1,2}\s+(\.zero-friction\/|\.zf-slot$)/.test(l));
  if (!lines.length) return;
  // Staged in full: the index holds every change, nothing is left in the work tree (git's second column is blank).
  const unstaged = (tryGit(['diff', '--name-only'], root) ?? '').split('\n').filter((f) => f && !f.startsWith('.zero-friction/') && f !== '.zf-slot');
  const untracked = lines.some((l) => l.trimStart().startsWith('??'));
  if (!unstaged.length && !untracked) return;
  if (bumpCounter('block-commit', key) > 1) return;
  stop(`Your block's work is not committed (${lines.slice(0, 5).map((l) => l.replace(/^[ MADRCUT?!]{1,2}\s+/, '')).join(', ')}${lines.length > 5 ? ', …' : ''}). Blocks that depend on yours start from your branch's commits, so commit it on your worktree's branch, in the project's convention (writing-commit-messages). If your task says not to commit, or the commit is denied, do not try again: stage the block's files instead (git add), or, if that is denied too, leave them as they are, and say in your report where the work is (staged in your worktree, its path). This note shows once; then return your report.`);
}

const failures = [];
const raw = [];
const accepted = [];
const lapsed = [];
// Each command gets what is left of the hook's time (hooks.json gives the exit gate 600 seconds, the PreToolUse run
// before a report the same), at most five minutes, so a slow check never makes Claude Code kill the hook with the
// later checks unrun. A check with no time left, or one that ran out of it, is named, not counted as passed or failed.
const DEADLINE = Math.floor(Date.now() - process.uptime() * 1000) + 540000;
const skipped = [];
// File lists are split so that one command line stays under what the shell takes (cmd.exe: 8,191 characters).
const LINE_MAX = process.platform === 'win32' ? 7800 : 100000;
function chunks(cmd, own) {
  const quoted = own.map(shellQuote);
  const room = Math.max(200, LINE_MAX - cmd.replaceAll('{files}', '').length);
  if (!cmd.includes('{files}')) return [quoted];
  const out = [[]];
  let len = 0;
  for (const q of quoted) {
    if (out.at(-1).length && len + q.length + 1 > room) { out.push([]); len = 0; }
    out.at(-1).push(q); len += q.length + 1;
  }
  return out;
}
for (const [cmd, own] of groups) {
  for (const part of chunks(cmd, own)) {
    const left = DEADLINE - Date.now();
    if (left < 15000) { skipped.push(cmd); break; }
    const r = sh(cmd.replaceAll('{files}', part.join(' ')), root, Math.min(300000, left));
    if (r.ok) continue;
    if (/\bETIMEDOUT\b/.test(r.output)) { skipped.push(cmd); break; }
    // A failure the person accepted as outside the delivery (known-failures.mjs) passes only while every error line
    // the check prints is one they accepted; any other line, in any project, still blocks.
    let k = null;
    try { k = classify(root, cmd, r.output); } catch {}
    if (k && !k.unknown.length) { accepted.push(...k.matched); continue; }
    if (k) lapsed.push(...k.stale);
    raw.push({ check: cmd, output: r.output });
    failures.push(`$ ${cmd.replaceAll('{files}', own.join(' '))}\n${tail(r.output, 2500)}`);
    break;
  }
}
// Checks left unrun for time: named once per session and set of checks, so the report does not call them passed.
function skippedNote() {
  const list = [...new Set(skipped)];
  if (!list.length || bumpCounter('skipped-for-time', `${key}-${list.join('|')}`) > 1) return;
  stop(`These checks did not run, or did not finish, in the time the exit hook has (this note shows once):\n${list.map((c) => `- ${c}`).join('\n')}\n\nRun them yourself on the files you changed before your report says they pass, or say in the report that they did not run. Then end with one line about it; do not resend your report or repeat a question.`);
}
try { if (raw.length) saveLastFailure(root, raw); } catch {}

// Known failures still failing are named once per session, so the report says the check is not clean.
function knownNote() {
  const ids = [...new Set(accepted.map((a) => a.id))].sort();
  if (!ids.length || bumpCounter('known', `${key}-${ids.join('-')}`) > 1) return;
  const list = [...new Map(accepted.map((a) => [a.id, a])).values()].map((a) => `- ${a.id}: ${a.reason} (accepted ${a.since}${a.by ? ` by ${a.by}` : ''}, until ${a.expires})`).join('\n');
  stop(`The checks fail only with failures the person accepted as outside this work (this note shows once and does not block again):\n${list}\n\nSay in your report, in one line, that they still fail and are handled apart. Do not try to fix them here. Then end with one line about it; do not resend your report or repeat a question.`);
}
// Rules held only on the lines the work added or changed (commands.changedLines), after the full checks pass.
if (!failures.length) {
  try {
    const cl = runChangedLines(root, config);
    if (cl.findings.length || cl.errors.length) failures.push(tail(describeFindings(cl), 2500));
  } catch {}
}
if (!failures.length) { resetCounter('gate', key); commitCheck(); startNote(); knownNote(); skippedNote(); gatesCheck(); reuseCheck(); unitsCheck(); recordsCheck(); reinventedCheck(); newComponentCheck(); readyCheck(); fullCheckNote(); finishedCheck(); passed(); }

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
stop(`Checks failed on the files you changed (attempt ${attempt} of ${max}). Fix the cause; do not disable the check.\n\nYour change touches: ${touched.join(', ')}. If a failure is in a project outside that list, find out first whether your change caused it (a shared config file you edited, a dependency) or it fails the same way without your change (\`node "${PLUGIN}/scripts/checks/on-base.mjs" "<command>"\` runs it on the base; that the line also exists there is no proof), for example only in this checkout (a build output or cache the main checkout has). Fix what your change caused. Do not edit a project you were not asked to change only to make the check pass: leave it, say in the report what fails and why, and ask the person; after ${max} attempts the gate lets the turn end. If the person then decides it stays out of this work, record their decision with \`node "${PLUGIN}/scripts/checks/known-failures.mjs" add --reason "<their reason>" --by "<who decided>"\` (only after their yes, never on your own): the gate then accepts exactly those error lines for 14 days and still blocks any new one.${lapsed.length ? `\n\nA known failure accepted earlier has expired: ${[...new Set(lapsed.map((l) => `${l.id} (${l.reason}, until ${l.expires})`))].join('; ')}. Ask the person whether to renew it or fix it.` : ''}\n\n${failures.join('\n\n')}`);
