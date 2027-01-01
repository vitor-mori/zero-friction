#!/usr/bin/env node
// PreToolUse: read-only agents cannot write; worktree sessions cannot write outside their worktree;
// a new file in a place a registered generator creates is stopped once with the generator's command.
// Each rule lives in write-guard/; this entry reads the hook input and applies them in order.
import path from 'node:path';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, agentName, deny, READ_ONLY_AGENTS } from '../scripts/lib/hookio.mjs';
import { readOnlyRule } from './write-guard/read-only.mjs';
import { shellEditRule } from './write-guard/edit-shell.mjs';
import { scriptWriteRule } from './write-guard/scratch.mjs';
import { frozenRule } from './write-guard/frozen.mjs';
import { generatorRule } from './write-guard/generator.mjs';
import { worktreeRule } from './write-guard/worktree.mjs';
import { mainCheckoutRule } from './write-guard/main-checkout.mjs';

export { isWriteShell } from './write-guard/shell-writes.mjs';
export { unquoted, packageCalls, pluginScripts } from './write-guard/command-parts.mjs';
export { READ_ONLY_TOOLS, READ_ONLY_SCRIPTS, readOnlyWrite } from './write-guard/read-only.mjs';
export { editShell, REASON } from './write-guard/edit-shell.mjs';
export { editScript, isScratch, SCRIPT_REASON, scriptRun } from './write-guard/scratch.mjs';
export { generatorReminder } from './write-guard/generator.mjs';
export { worktreeRoot, openDeliveryWorktree } from './write-guard/worktree.mjs';

const WRITE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

// The reason given when a rule throws (an unreadable .git file, a broken config) on a file write.
export function internalErrorReason(err) {
  // Node's file errors already start with their code ("EACCES: permission denied, open ...").
  const message = String(err?.message || err);
  const what = err?.code && !message.startsWith(err.code) ? `${err.code}: ${message}` : message;
  return `zero-friction's write guard could not check this write because of an internal error (${what}). The write was stopped, since an unchecked write could land in another checkout or a frozen file. Fix the cause (often a file the guard reads, such as a worktree's .git file or .zero-friction/config.json), then retry; shell commands still run, so they can be used to look.`;
}

if (isMain(import.meta.url)) {
  const input = readInput();
  const tool = input.tool_name;
  try {
    guard(input, tool);
  } catch (err) {
    // A file write is held, since letting it through unchecked is what the guard is for. A shell command goes on
    // (with a note on stderr): a broken guard must not stop the commands the person would use to see why.
    if (WRITE_TOOLS.includes(tool)) deny(internalErrorReason(err));
    process.stderr.write(`zero-friction write guard: skipped after an internal error: ${err?.message || err}\n`);
  }
  process.exit(0);
}

function guard(input, tool) {
  const cwd = input.cwd || process.cwd();
  const agent = agentName(input);

  if (READ_ONLY_AGENTS.includes(agent)) readOnlyRule(agent, tool, cwd, input.tool_input?.command, { writes: WRITE_TOOLS.includes(tool) });
  // PowerShell (Claude Code's tool on Windows) runs node -e and scratch scripts the same way; its own cmdlets are left to
  // the read-only rule, since a session edits with Set-Content as rarely as with a redirection.
  if (tool === 'Bash' || tool === 'PowerShell') shellEditRule(cwd, input.tool_input?.command, input);
  if (tool === 'Write') scriptWriteRule(cwd, input.tool_input?.file_path, input.tool_input?.content);
  if (!WRITE_TOOLS.includes(tool)) return;
  // One call can write several files (a Codex apply_patch): each one is checked.
  for (const target of input.files) checkWrite(input, tool, cwd, agent, path.resolve(cwd, target));
}

function checkWrite(input, tool, cwd, agent, abs) {
  frozenRule(cwd, abs);
  if (tool === 'Write') generatorRule(input, cwd, abs);
  if (worktreeRule(cwd, agent, abs)) return;
  mainCheckoutRule(cwd, agent);
}
