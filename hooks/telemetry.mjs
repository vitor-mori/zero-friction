#!/usr/bin/env node
// Opt-in failure reports (scripts/telemetry/telemetry.mjs), silent in every case: prints nothing and always exits 0.
// - PostToolUseFailure on Bash: a plugin script that refused how it was called, or ended with an error, is recorded
//   (a crash is recorded by the script itself).
// - SessionStart and SessionEnd: when a send is due, it starts in the background and the hook returns at once.
import { readInput } from '../scripts/lib/hookio.mjs';
import { consent } from '../scripts/telemetry/telemetry/consent.mjs';
import { record } from '../scripts/telemetry/telemetry/record.mjs';
import { pluginScriptOf, classifyFailure } from '../scripts/telemetry/telemetry/classify.mjs';
import { spawnIfDue } from '../scripts/telemetry/telemetry.mjs';

try {
  const input = readInput();
  const cwd = input.cwd || process.cwd();
  if (consent({ cwd }).enabled) {
    if (input.hook_event_name === 'PostToolUseFailure') {
      const source = !input.is_interrupt && input.tool_name === 'Bash' ? pluginScriptOf(input.tool_input?.command) : null;
      const found = source ? classifyFailure(input.error, input.tool_input?.command) : null;
      if (found) record({ kind: found.kind, source, signature: found.signature }, { cwd, session: input.session_id, client: input.client });
    } else if (input.hook_event_name === 'SessionStart' || input.hook_event_name === 'SessionEnd') {
      spawnIfDue({ cwd });
    }
  }
} catch {}
process.exit(0);
