#!/usr/bin/env node
// Opt-in failure reports (scripts/telemetry/telemetry.mjs). Always exits 0, and prints nothing except one line once:
// - PostToolUseFailure on Bash: a plugin script that refused how it was called, or ended with an error, is recorded
//   (a crash is recorded by the script itself); the call also counts for the friction of the flow (flow.mjs trackCall:
//   the same call with the same result again and again, a standard step typed by hand).
// - SessionEnd: an exit gate of the session that never finished is recorded (flow.mjs), and the session's counts go.
//   SessionStart and SessionEnd also sweep counts and marks older than a week, whether reports are on or not.
// - SessionStart and SessionEnd: when a send is due, it starts in the background and the hook returns at once.
// - SessionStart, when reports are on and where they go changed since the last time it was said (first time on,
//   another endpoint): a systemMessage naming where they go and how to turn them off, once.
import { readInput, out } from '../scripts/lib/hookio.mjs';
import { consent } from '../scripts/telemetry/telemetry/consent.mjs';
import { record } from '../scripts/telemetry/telemetry/record.mjs';
import { pluginScriptOf, classifyFailure } from '../scripts/telemetry/telemetry/classify.mjs';
import { spawnIfDue, announcement } from '../scripts/telemetry/telemetry.mjs';
import { trackCall, sessionEnded, sweepFlow } from '../scripts/telemetry/telemetry/flow.mjs';

try {
  const input = readInput();
  const cwd = input.cwd || process.cwd();
  // Old per-session counts and gate marks go whether reports are on or not (a readdir and a stat when there are any).
  if (input.hook_event_name === 'SessionStart' || input.hook_event_name === 'SessionEnd') sweepFlow();
  // The session's own counts and gate marks go at its end either way; a cut-off gate is recorded only when reports are on.
  if (input.hook_event_name === 'SessionEnd') sessionEnded({ session: input.session_id });
  if (consent({ cwd }).enabled) {
    if (input.hook_event_name === 'PostToolUseFailure') {
      const source = !input.is_interrupt && input.tool_name === 'Bash' ? pluginScriptOf(input.tool_input?.command) : null;
      const found = source ? classifyFailure(input.error, input.tool_input?.command) : null;
      if (found) record({ kind: found.kind, source, signature: found.signature }, { cwd, session: input.session_id, client: input.client });
      if (!input.is_interrupt && input.tool_name === 'Bash') trackCall({ command: input.tool_input?.command, ok: false, output: input.error, cwd, session: input.session_id, agent: input.agent_id, client: input.client });
    } else if (input.hook_event_name === 'SessionStart' || input.hook_event_name === 'SessionEnd') {
      const message = input.hook_event_name === 'SessionStart' ? announcement({ cwd }) : null;
      spawnIfDue({ cwd });
      if (message) out({ systemMessage: message });
    }
  }
} catch {}
process.exit(0);
