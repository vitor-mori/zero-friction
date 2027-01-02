#!/usr/bin/env node
// PreToolUse on Bash: in a project with addons.rtk.enabled (mode plugin-hook or auto), asks `rtk rewrite` for the
// compact form of the command and hands it back as updatedInput, so RTK filters the output without RTK's global
// hook or its long command list. In Claude Code no permission decision is returned: the changed command goes
// through the normal permission rules (and auto mode). Codex takes updatedInput only with permissionDecision
// "allow" and marks the hook failed otherwise (learn.chatgpt.com/docs/hooks, read 2026-12-23); that "allow" may also
// skip Codex's own approval of the command, so under Codex the hook rewrites nothing. In Claude Code's auto mode
// (the hook input's permission_mode is "auto", code.claude.com/docs/en/hooks, read 2026-12-30) the classifier sees
// that a hook changed the call's input and turns it away, and other calls of the same batch fail with it: there the
// command goes as it is, with a line of context naming the rtk form (once per session). Any failure leaves the
// command as it was.
// Only read-only commands are rewritten (readOnlyCommand below): a permission rule such as Bash(git push:*) or
// Bash(rm:*) matches the command as written, and `rtk git push` would no longer match it. And only in a project set up
// with zero-friction (its .zero-friction/config.json): a default in the person's user file alone does not turn it on.
import { spawnSync } from 'node:child_process';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, out, bumpCounter, readState } from '../scripts/lib/hookio.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';
import { which, extraBinDirs, addonsConfig } from '../scripts/setup/addons.mjs';

// One simple command (no pipe, list, redirection, substitution or line break) that only reads: git status, log,
// diff, show and listing branches; ls, tree, grep, rg, find without an action that writes or runs, cat, head, tail,
// wc; and test runners. Anything else (push, commit, reset, checkout, rm, mv, installs, curl, wget, ...) is left alone.
const GIT_READ = new Set(['status', 'log', 'diff', 'show']);
const BRANCH_LIST = /^(-a|-r|-v|-vv|--all|--remotes|--list|--show-current|--verbose|--no-color|--color)$/;
const READERS = new Set(['ls', 'tree', 'grep', 'egrep', 'fgrep', 'rg', 'cat', 'head', 'tail', 'wc']);
const FIND_WRITES = /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/;
const TEST_RUNNERS = [['vitest'], ['jest'], ['pytest'], ['cargo', 'test'], ['go', 'test'], ['npm', 'test'], ['pnpm', 'test'], ['yarn', 'test'], ['playwright', 'test'], ['npx', 'vitest'], ['npx', 'jest'], ['npx', 'playwright', 'test'], ['rake', 'test'], ['rspec']];
export function readOnlyCommand(command) {
  const cmd = String(command || '').trim();
  if (!cmd || /[;&|<>`$\r\n\\(){}]/.test(cmd)) return false;
  const words = cmd.split(/\s+/);
  const [first, second] = words;
  if (first === 'git') {
    if (GIT_READ.has(second)) return !words.some((w) => /^--output(=|$)|^-o$/.test(w));
    if (second === 'branch') return words.slice(2).every((w) => BRANCH_LIST.test(w));
    return false;
  }
  if (first === 'find') return !words.some((w) => FIND_WRITES.test(w));
  if (READERS.has(first)) return true;
  // A snapshot update (-u) writes files.
  return TEST_RUNNERS.some((r) => r.every((w, i) => words[i] === w)) && !words.some((w) => /^(-u|--update|--updateSnapshot|--update-snapshots)$/.test(w));
}

export function rewrite(input, env = process.env) {
  if (input.tool_name !== 'Bash' || !input.tool_input?.command) return null;
  const cmd = input.tool_input.command;
  if (/^\s*rtk\s/.test(cmd) || !readOnlyCommand(cmd)) return null;
  let loaded;
  try { loaded = loadConfig(input.cwd || env.CLAUDE_PROJECT_DIR || process.cwd()); } catch { return null; }
  if (!loaded.configured) return null;
  const rtk = addonsConfig(loaded.config).rtk;
  if (!rtk.enabled || rtk.mode === 'global' || rtk.mode === 'off') return null;
  const bin = which('rtk', env, extraBinDirs());
  if (!bin) return null;
  const r = spawnSync(bin, ['rewrite', cmd], { encoding: 'utf8', timeout: 3000, env });
  // The answer is in stdout, not in the exit code: rtk rewrite prints the new command and can exit non-zero
  // when it rewrote one (seen on Windows, rtk with Git Bash). A rewrite is one line that starts with rtk.
  const next = String(r.stdout || '').trim();
  if (r.error || r.signal || !next || next === cmd.trim() || next.includes('\n') || !/^rtk\s/.test(next)) return null;
  // What rtk hands back must still be a read-only command once its own name is taken off.
  if (!readOnlyCommand(next.replace(/^rtk\s+/, ''))) return null;
  return { ...input.tool_input, command: next };
}

// The hook's answer for a rewritten command, by the tool that runs the hook.
// None under Codex: its updatedInput needs "allow", which would approve the command for the person.
// In auto mode, no change to the input: only a line of context, the first time in the session (`firstNote`).
export function answer(updated, client = 'claude', mode = '', firstNote = true) {
  if (client === 'codex') return null;
  if (mode === 'auto') return firstNote ? { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: `rtk could filter this command's output: ${updated.command}. In auto mode the plugin does not rewrite commands; prefix read-only ones with rtk yourself.` } } : null;
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: updated } };
}

if (isMain(import.meta.url)) {
  const input = readInput();
  const key = input.session_id || 'nosession';
  // Whether an answer can come at all is known before the config, rtk and `rtk rewrite` are read: none under Codex,
  // and in auto mode none after the session's first note.
  const silent = input.client === 'codex' || (input.permission_mode === 'auto' && (readState('rtk-auto-note', key)?.n || 0) >= 1);
  const updated = silent ? null : rewrite(input);
  const first = () => bumpCounter('rtk-auto-note', key) === 1;
  const reply = updated && answer(updated, input.client, input.permission_mode, input.permission_mode === 'auto' ? first() : true);
  if (reply) out(reply);
}
