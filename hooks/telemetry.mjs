#!/usr/bin/env node
// Opt-in failure reports (scripts/telemetry/telemetry.mjs). Always exits 0, and prints nothing except one line once:
// - PostToolUseFailure on Bash: a plugin script that refused how it was called, or ended with an error, is recorded
//   (a crash is recorded by the script itself).
// - SessionStart and SessionEnd: when a send is due, it starts in the background and the hook returns at once.
// - SessionStart, when reports are on and where they go changed since the last time it was said (first time on,
//   another via, endpoint or gh account): a systemMessage naming where they go and how to turn them off, once.
import { readInput, out } from '../scripts/lib/hookio.mjs';
import { consent } from '../scripts/telemetry/telemetry/consent.mjs';
import { record } from '../scripts/telemetry/telemetry/record.mjs';
import { pluginScriptOf, classifyFailure } from '../scripts/telemetry/telemetry/classify.mjs';
import { spawnIfDue, announcement } from '../scripts/telemetry/telemetry.mjs';

try {
  const input = readInput();
  const cwd = input.cwd || process.cwd();
  if (consent({ cwd }).enabled) {
    if (input.hook_event_name === 'PostToolUseFailure') {
      const source = !input.is_interrupt && input.tool_name === 'Bash' ? pluginScriptOf(input.tool_input?.command) : null;
      const found = source ? classifyFailure(input.error, input.tool_input?.command) : null;
      if (found) record({ kind: found.kind, source, signature: found.signature }, { cwd, session: input.session_id, client: input.client });
    } else if (input.hook_event_name === 'SessionStart' || input.hook_event_name === 'SessionEnd') {
      const message = input.hook_event_name === 'SessionStart' ? announcement({ cwd }) : null;
      spawnIfDue({ cwd });
      if (message) out({ systemMessage: message });
    }
  }
} catch {}
process.exit(0);
