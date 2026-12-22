#!/usr/bin/env node
// PreToolUse on Bash: in a project with addons.rtk.enabled (mode plugin-hook or auto), asks `rtk rewrite` for the
// compact form of the command and hands it back as updatedInput, so RTK filters the output without RTK's global
// hook or its long command list. No permission decision is returned: the changed command goes through the normal
// permission rules. Any failure leaves the command as it was.
import { spawnSync } from 'node:child_process';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, out } from '../scripts/lib/hookio.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';
import { which, extraBinDirs, addonsConfig } from '../scripts/setup/addons.mjs';

export function rewrite(input, env = process.env) {
  if (input.tool_name !== 'Bash' || !input.tool_input?.command) return null;
  let config;
  try { config = loadConfig(input.cwd || env.CLAUDE_PROJECT_DIR || process.cwd()).config; } catch { return null; }
  const rtk = addonsConfig(config).rtk;
  if (!rtk.enabled || rtk.mode === 'global' || rtk.mode === 'off') return null;
  const bin = which('rtk', env, extraBinDirs());
  if (!bin) return null;
  const cmd = input.tool_input.command;
  if (/^\s*rtk\s/.test(cmd)) return null;
  const r = spawnSync(bin, ['rewrite', cmd], { encoding: 'utf8', timeout: 3000, env });
  // The answer is in stdout, not in the exit code: rtk rewrite prints the new command and can exit non-zero
  // when it rewrote one (seen on Windows, rtk with Git Bash). A rewrite is one line that starts with rtk.
  const next = String(r.stdout || '').trim();
  if (r.error || r.signal || !next || next === cmd.trim() || next.includes('\n') || !/^rtk\s/.test(next)) return null;
  return { ...input.tool_input, command: next };
}

if (isMain(import.meta.url)) {
  const updated = rewrite(readInput());
  if (updated) out({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: updated } });
}
