// Runs the affected checks on the gate's files, within the hook's time, then the rules held only on the lines the
// work added or changed.
import { tail } from '../../scripts/lib/hookio.mjs';
import { shCheck, shellQuote } from '../../scripts/lib/run.mjs';
import { affectedGroups } from '../../scripts/checks/affected.mjs';
import { classify, saveLastFailure } from '../../scripts/checks/known-failures.mjs';
import { runChangedLines, describeFindings } from '../../scripts/checks/changed-lines.mjs';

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

// The end of the time the gate's commands may take: 540 seconds from the start of the hook process, which leaves
// room under the 600 seconds hooks.json gives it. The checks, the changed-lines rules and the reuse scan share it.
export function gateDeadline() {
  return Math.floor(Date.now() - process.uptime() * 1000) + 540000;
}

// Each changed file runs the affected checks of its project (a project's own list, or the top-level one).
// The same command for several projects runs once with all their files.
// Each command gets what is left of the hook's time (hooks.json gives the exit gate 600 seconds, the PreToolUse run
// before a report the same), at most five minutes, so a slow check never makes Claude Code kill the hook with the
// later checks unrun. A check with no time left, or one that ran out of it, is named, not counted as passed or failed.
// Returns { failures, accepted, lapsed, skipped, failed }.
export function runAffected({ root, config, files }) {
  const groups = affectedGroups(config, files);
  const failures = [];
  const raw = [];
  const accepted = [];
  const lapsed = [];
  const skipped = [];
  const DEADLINE = gateDeadline();
  for (const [cmd, own] of groups) {
    for (const part of chunks(cmd, own)) {
      const left = DEADLINE - Date.now();
      if (left < 15000) { skipped.push(cmd); break; }
      const r = shCheck(cmd.replaceAll('{files}', part.join(' ')), root, Math.min(300000, left));
      if (r.ok) continue;
      if (/\bETIMEDOUT\b/.test(r.output)) { skipped.push(cmd); break; }
      // A failure the person accepted as outside the delivery (known-failures.mjs) passes only while every error line
      // the check prints is one they accepted; any other line, in any project, still blocks.
      let k = null;
      try { k = classify(root, cmd, r.output); } catch {}
      if (k && !k.unknown.length) { accepted.push(...k.matched); continue; }
      if (k) lapsed.push(...k.stale);
      raw.push({ check: cmd, output: r.output, files: own });
      failures.push(`$ ${cmd.replaceAll('{files}', own.join(' '))}\n${tail(r.output, 2500)}`);
      break;
    }
  }
  try { if (raw.length) saveLastFailure(root, raw); } catch {}
  // Rules held only on the lines the work added or changed (commands.changedLines), after the full checks pass.
  if (!failures.length) {
    try {
      const cl = runChangedLines(root, config, { deadline: DEADLINE });
      skipped.push(...(cl.skipped || []).map((n) => `commands.changedLines: ${n}`));
      if (cl.findings.length || cl.errors.length) {
        const text = describeFindings(cl);
        failures.push(tail(text, 2500));
        raw.push({ check: 'commands.changedLines', output: text, files });
      }
    } catch {}
  }
  // `failed`: each failed check with its output and files, for the count of the same failure (exit-gate/same-failure.mjs).
  return { failures, accepted, lapsed, skipped, failed: raw };
}
