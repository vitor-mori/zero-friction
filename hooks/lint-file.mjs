#!/usr/bin/env node
// PostToolUse on Edit/Write/MultiEdit: format and lint only the edited file. On Bash: only after a command let through
// with ZF_EDIT_REASON, the files it changed; and, for any command, the count of flags that turn Nx's cache off
// (checks/cache-flags.mjs), which adds one line of context once per session from the third.
import path from 'node:path';
import fs from 'node:fs';
import { readInput, tail, out } from '../scripts/lib/hookio.mjs';
import { loadConfig, configFor } from '../scripts/lib/config.mjs';
import { matches } from '../scripts/lib/glob.mjs';
import { shCheck, shellQuote } from '../scripts/lib/run.mjs';
import { recordWrite } from '../scripts/lib/session-work.mjs';
import { reasonedFiles } from './write-guard/reason-edits.mjs';
import { cacheFlagNote } from '../scripts/checks/cache-flags.mjs';
import { trackCall } from '../scripts/telemetry/telemetry/flow.mjs';

// hooks.json gives this hook 120 seconds; each command gets what is left (a formatter and a linter that each took
// the full 120 seconds let Claude Code kill the hook with nothing reported).
const DEADLINE = Math.floor(Date.now() - process.uptime() * 1000) + 110000;
const notes = [];
// Any error of the hook itself ends it with one line on stderr and no verdict on the file.
try { main(); } catch (e) {
  process.stderr.write(`zero-friction lint-file: skipped after an internal error: ${String(e?.message || e).split('\n')[0]}\n`);
  process.exit(0);
}

function main() {
  const input = readInput();
  const cwd = input.cwd || process.cwd();
  // A shell command let through with its reason (ZF_EDIT_REASON, write-guard/reason-edits.mjs): the files it changed.
  // Any other shell command: nothing to do.
  const reasoned = input.tool_name === 'Bash' ? reasonedFiles(input) : null;
  let cacheNote = null;
  if (input.tool_name === 'Bash') { try { cacheNote = cacheFlagNote(input); } catch {} }
  // The opt-in report's count of repeated plugin calls and steps typed by hand (flow.mjs; nothing when reports are off).
  if (input.tool_name === 'Bash') trackCall({ command: input.tool_input?.command, ok: true, output: () => outputOf(input.tool_response), cwd, session: input.session_id, agent: input.agent_id, client: input.client });
  if (input.tool_name === 'Bash' && !reasoned?.files.length) {
    if (cacheNote) out({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: cacheNote } });
    process.exit(0);
  }
  const targets = reasoned ? reasoned.files.map((f) => path.join(reasoned.root, f)) : input.files.map((f) => path.resolve(cwd, f));
  // One call can write several files (a Codex apply_patch): each one is formatted and linted.
  // The exit gate checks each agent on the files it wrote (session-work.mjs).
  try { recordWrite(input.session_id, input.agent_id, targets); } catch {}
  const failures = [];
  if (cacheNote) notes.push(cacheNote);
  if (reasoned?.more) notes.push(`The command changed ${reasoned.files.length + reasoned.more} files; ${reasoned.files.length} were formatted and linted here: run the project's lint on the other ${reasoned.more}.`);
  for (const file of targets) failures.push(...lintOne(file));
  if (failures.length) {
    process.stderr.write(`Lint failed. Fix it before moving on:\n${[...notes, ...failures].join('\n\n')}\n`);
    process.exit(2);
  }
  if (notes.length) out({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: notes.join('\n') } });
}

// What a shell call printed, whatever shape the agent sends it in.
function outputOf(res) {
  if (res == null) return '';
  if (typeof res === 'string') return res;
  if (typeof res.stdout === 'string' || typeof res.stderr === 'string') return `${res.stdout || ''}\n${res.stderr || ''}`;
  try { return JSON.stringify(res); } catch { return ''; }
}

function run(cmd, rel, root) {
  const left = DEADLINE - Date.now();
  if (left < 3000) return { skipped: true };
  return shCheck(cmd.replaceAll('{file}', shellQuote(rel)), root, left);
}

function lintOne(abs) {
  if (!fs.existsSync(abs)) return [];
  let loaded;
  try { loaded = loadConfig(path.dirname(abs)); } catch { return []; }
  const { root, configured, config } = loaded;
  if (!configured) return [];
  const rel = path.relative(root, abs).split(path.sep).join('/');
  if (rel.startsWith('..') || rel.startsWith('.zero-friction/')) return [];
  const own = configFor(config, rel, matches).commands;
  const failed = [];
  const read = () => { try { return fs.readFileSync(abs); } catch { return null; } };
  const before = own.formatFile.length ? read() : null;
  for (const cmd of own.formatFile) {
    const r = run(cmd, rel, root);
    if (r.skipped) { notes.push(`${rel}: \`${cmd}\` did not run, the hook's time ran out; run it yourself.`); continue; }
    if (!r.ok) failed.push(`$ ${cmd.replaceAll('{file}', rel)} (format)\n${tail(r.output, 2000)}`);
  }
  const after = before && read();
  if (before && after && !before.equals(after)) notes.push(`${rel}: file reformatted by the project's formatter; read it again before the next edit.`);
  for (const cmd of own.lintFile) {
    const r = run(cmd, rel, root);
    if (r.skipped) { notes.push(`${rel}: \`${cmd}\` did not run, the hook's time ran out; run it yourself.`); continue; }
    if (!r.ok) failed.push(`$ ${cmd.replaceAll('{file}', rel)}\n${tail(r.output, 2000)}`);
  }
  return failed;
}
