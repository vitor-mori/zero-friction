#!/usr/bin/env node
// Stop and SubagentStop: run the affected checks on changed files; block the stop while they fail.
// When they pass, scan the change for repeated code and stop once per new finding with where it repeats.
// The pieces live in exit-gate/ (which files, the check run, the failure) and exit-gate/notes/ (one note each); this
// entry reads the hook input and runs them in order.
import { recordAffectedPass } from '../scripts/checks/affected/pass.mjs';
import { readInput, block, deny, out, agentName, bumpCounter, resetCounter, readState, writeState, READ_ONLY_AGENTS, READ_ONLY_BUILTIN } from '../scripts/lib/hookio.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';
import { changedFiles } from '../scripts/lib/run.mjs';
import { ownBase } from '../scripts/lib/branch-start.mjs';
import { sessionBase } from '../scripts/lib/session-work.mjs';
import { runningDelivery, gateFiles, treeHash, gateSignature, passMark, samePass } from './exit-gate/scope.mjs';
import { collector } from './exit-gate/collect.mjs';
import { versionLine } from './exit-gate/notes/plugin-version.mjs';
import { runAffected } from './exit-gate/checks.mjs';
import { failedStop } from './exit-gate/failed.mjs';
import { commitCheck } from './exit-gate/notes/commit.mjs';
import { startNote } from './exit-gate/notes/start-note.mjs';
import { knownNote } from './exit-gate/notes/known-failures.mjs';
import { skippedNote } from './exit-gate/notes/skipped.mjs';
import { gatesCheck } from './exit-gate/notes/gates.mjs';
import { reuseCheck } from './exit-gate/notes/reuse.mjs';
import { unitsCheck } from './exit-gate/notes/units.mjs';
import { recordsCheck } from './exit-gate/notes/records.mjs';
import { reinventedCheck } from './exit-gate/notes/reinvented.mjs';
import { newComponentCheck } from './exit-gate/notes/new-component.mjs';
import { readyCheck } from './exit-gate/notes/ready.mjs';
import { fullCheckNote } from './exit-gate/notes/full-check.mjs';
import { finishedCheck } from './exit-gate/notes/finished-worktrees.mjs';
import { askedCheck } from './exit-gate/notes/asked-recorded.mjs';
import { sameFailureReset } from './exit-gate/same-failure.mjs';
import { isUnchecked } from '../scripts/lib/unchecked.mjs';
import { gateStarted } from '../scripts/telemetry/telemetry/flow.mjs';

// Any error of the gate itself (a broken record, an unreadable file) ends the hook with one line on stderr and lets
// the stop through: a broken gate must never hold a session.
try { main(); } catch (e) {
  process.stderr.write(`zero-friction exit gate: skipped after an internal error: ${String(e?.message || e).split('\n')[0]}\n`);
  process.exit(0);
}

function main() {
  const input = readInput();
  const cwd = input.cwd || process.cwd();
  if (READ_ONLY_AGENTS.includes(agentName(input)) || READ_ONLY_BUILTIN.includes(input.agent_type)) process.exit(0);
  // Claude Code 2.1.354 and later: a stop hook can no longer hold back a subagent's StructuredOutput call, which is how
  // every run-delivery agent returns its report. So for the implementer the same gate also runs as a PreToolUse hook on
  // that call, and answers with a denial instead of a block. Other agents and tools pass.
  const beforeReport = input.hook_event_name === 'PreToolUse';
  if (beforeReport && (input.tool_name !== 'StructuredOutput' || agentName(input) !== 'implementer')) process.exit(0);
  const stop = (reason) => (beforeReport ? deny(reason) : block(reason));
  // Every note of one stop is collected and the stop is held once with all of them: a session once stopped five times in
  // a row, one note each, each stop a full hook run. Each note keeps its own once-per-session bookkeeping.
  const notes = collector();
  // The main session stopping while a run-delivery workflow is still running: the workflow's agents work in their own
  // worktrees and its check and review are still to come, so the stop is let through with a note instead of a block.
  if (!input.agent_id && !beforeReport && runningDelivery(input.background_tasks)) {
    if (bumpCounter('delivery-running', input.session_id || 'nosession') === 1) out({ systemMessage: 'zero-friction: a run-delivery workflow is still running; the exit checks run on the session\'s next stop after it returns.' });
    process.exit(0);
  }

  // An invalid config is reported by SessionStart and config.mjs validate; this hook stays out of the way.
  let loaded;
  try { loaded = loadConfig(cwd); } catch { process.exit(0); }
  const { root, configured, config } = loaded;
  if (!configured) process.exit(0);
  // Counted from where this session started when that is later than the branch's own start, so a branch with no
  // recorded start (an issue branch made by hand) does not bring in everything since the default branch.
  const agentId = input.agent_id || null;
  const key = `${input.session_id || 'nosession'}-${input.agent_id || 'main'}`;
  const gateBase = sessionBase(root, input.session_id, ownBase(root, config));
  const changed = changedFiles(root, config.gitHost?.baseBranch || 'main', gateBase);
  const files = gateFiles({ input, root, changed, beforeReport, config });
  // The PreToolUse run before an implementer's report passed on this very tree: its stop does not run the checks again.
  // Only an agent whose report passed has that record, so the tree is hashed only then, not at every subagent's stop.
  const reportPassed = agentId && !beforeReport ? readState('report-gate-passed', key, '') : '';
  if (reportPassed && reportPassed === treeHash(root)) process.exit(0);
  const ctx = { input, cwd, root, config, agentId, key, gateBase, changed, files, stop: notes.add, context: notes.context };

  // The stop goes through. Before an implementer's report, the tree that passed is kept, so its stop does not run the
  // checks a second time.
  // With notes, the stop is held once with all of them (and, for the session, the line about a newer plugin version).
  function passed() {
    const version = !agentId && !beforeReport ? versionLine(ctx) : '';
    const text = notes.text(version);
    if (text) stop(text);
    if (version) out({ systemMessage: `zero-friction: ${version}` });
    if (beforeReport && agentId) writeState('report-gate-passed', key, treeHash(root));
    process.exit(0);
  }

  // Only Markdown or paths no check reads changed (a spec, a plan, a usage skill, agent settings): no build or test check.
  // The records the change owes and the open delivery's readiness still apply, unless only agent tooling and plugin
  // state changed (lib/unchecked.mjs), which owe neither.
  if (!files.length) { askedCheck(ctx); commitCheck(ctx); if (changed.some((f) => !isUnchecked(config, f))) { recordsCheck(ctx); readyCheck(ctx); } fullCheckNote(ctx); finishedCheck(ctx); passed(); }

  // The checks passed on these very files at an earlier stop of this session or agent: the same read, so not run again.
  const signature = gateSignature(root, config, files, gateBase, { changed });
  // A pass with accepted known failures is kept too, tied to the records and their earliest end, so a stop that changed
  // nothing does not run the whole check again; a record that ends or changes runs it again.
  const same = samePass(root, readState('gate-passed', key, ''), signature);
  // The opt-in report's mark of a run in progress: a run cut off by the time limit or an interrupt leaves it (flow.mjs).
  const ran = same ? () => {} : gateStarted({ key, cwd: root, session: input.session_id, client: input.client });
  let run;
  try { run = same ? { failures: [], accepted: [], lapsed: [], skipped: [] } : runAffected(ctx); } finally { ran(); }
  if (!run.failures.length && !run.skipped.length && !same) { writeState('gate-passed', key, passMark(root, signature, run.accepted)); try { recordAffectedPass(root, files); } catch {} }
  if (!run.failures.length) {
    resetCounter('gate', key);
    sameFailureReset(ctx);
    // The order of the one message: a question the records already answer, what failed or did not run, then the records, the repeated code, the new units and
    // the delivery's readiness, then the rest.
    askedCheck(ctx); knownNote(ctx, run.accepted); skippedNote(ctx, run.skipped); startNote(ctx); commitCheck(ctx); gatesCheck(ctx);
    recordsCheck(ctx); reuseCheck(ctx); unitsCheck(ctx); reinventedCheck(ctx); newComponentCheck(ctx); readyCheck(ctx); fullCheckNote(ctx); finishedCheck(ctx);
    passed();
  }
  failedStop({ ...ctx, stop }, run);
}
