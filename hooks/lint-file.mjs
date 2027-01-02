#!/usr/bin/env node
// PostToolUse on Edit/Write/MultiEdit: format and lint only the edited file. On Bash: only after a command let through
// with ZF_EDIT_REASON, the files it changed; and, for any command, the count of flags that turn Nx's cache off
// (checks/cache-flags.mjs), which adds one line of context once per session from the third. A lint that passed only
// because Nx's boundaries rule had no project graph gets a note to warm the graph and lint again.
import path from 'node:path';
import fs from 'node:fs';
import { readInput, tail, out } from '../scripts/lib/hookio.mjs';
import { trackCall } from '../scripts/telemetry/telemetry/flow.mjs';

// The hook runs after every Bash call, where it almost always has nothing to do: the modules that lint, read the
// config or count cache flags load only when the command could need them (dynamic import below). flow.mjs is loaded
// by hookio.mjs already.
const REASON_HINT = /\bZF_EDIT_REASON=/;
const CACHE_FLAG_HINT = /NX_NO_CLOUD|--no-cloud|NX_SKIP_NX_CACHE|--skip-nx-cache|NX_DAEMON/;
// What Nx's module boundaries rule (@nx/eslint-plugin, also run by @nx/oxlint's boundaries plugin) prints, on stdout
// and with exit 0, when no project graph is cached yet (a fresh clone or worktree): the rule skipped the file.
const NO_GRAPH = /No cached ProjectGraph is available/;

// hooks.json gives this hook 120 seconds; each command gets what is left (a formatter and a linter that each took
// the full 120 seconds let Claude Code kill the hook with nothing reported).
const DEADLINE = Math.floor(Date.now() - process.uptime() * 1000) + 110000;
const notes = [];
let lib;
// Any error of the hook itself ends it with one line on stderr and no verdict on the file.
try { await main(); } catch (e) {
  process.stderr.write(`zero-friction lint-file: skipped after an internal error: ${String(e?.message || e).split('\n')[0]}\n`);
  process.exit(0);
}

async function main() {
  const input = readInput();
  const cwd = input.cwd || process.cwd();
  const bash = input.tool_name === 'Bash';
  const command = String(input.tool_input?.command || '');
  // The opt-in report's count of repeated plugin calls and steps typed by hand (flow.mjs; nothing when reports are off).
  if (bash) trackCall({ command, ok: true, output: () => outputOf(input.tool_response), cwd, session: input.session_id, agent: input.agent_id, client: input.client });
  if (bash && !REASON_HINT.test(command) && !CACHE_FLAG_HINT.test(command)) process.exit(0);
  // A shell command let through with its reason (ZF_EDIT_REASON, write-guard/reason-edits.mjs): the files it changed.
  // Any other shell command: only the count of cache flags.
  const reasoned = bash && REASON_HINT.test(command) ? (await import('./write-guard/reason-edits.mjs')).reasonedFiles(input) : null;
  let cacheNote = null;
  if (bash && CACHE_FLAG_HINT.test(command)) { try { cacheNote = (await import('../scripts/checks/cache-flags.mjs')).cacheFlagNote(input); } catch {} }
  if (bash && !reasoned?.files.length) {
    if (cacheNote) out({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: cacheNote } });
    process.exit(0);
  }
  const [config, glob, run, work] = await Promise.all([import('../scripts/lib/config.mjs'), import('../scripts/lib/glob.mjs'), import('../scripts/lib/run.mjs'), import('../scripts/lib/session-work.mjs')]);
  lib = { loadConfig: config.loadConfig, configFor: config.configFor, matches: glob.matches, shCheck: run.shCheck, shellQuote: run.shellQuote };
  const targets = reasoned ? reasoned.files.map((f) => path.join(reasoned.root, f)) : input.files.map((f) => path.resolve(cwd, f));
  // One call can write several files (a Codex apply_patch): each one is formatted and linted.
  // The exit gate checks each agent on the files it wrote (session-work.mjs).
  try { work.recordWrite(input.session_id, input.agent_id, targets); } catch {}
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
  return lib.shCheck(cmd.replaceAll('{file}', lib.shellQuote(rel)), root, left);
}

function lintOne(abs) {
  if (!fs.existsSync(abs)) return [];
  let loaded;
  try { loaded = lib.loadConfig(path.dirname(abs)); } catch { return []; }
  const { root, configured, config } = loaded;
  if (!configured) return [];
  const rel = path.relative(root, abs).split(path.sep).join('/');
  if (rel.startsWith('..') || rel.startsWith('.zero-friction/')) return [];
  const own = lib.configFor(config, rel, lib.matches).commands;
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
    else noGraphNote(r.output, root);
  }
  return failed;
}

// A lint that passed because Nx's boundaries rule skipped itself: a dependency across the tags' direction goes
// through unseen until a project graph is cached. One note per hook run.
function noGraphNote(output, root) {
  if (!NO_GRAPH.test(String(output || '')) || !fs.existsSync(path.join(root, 'nx.json'))) return;
  const note = 'Nx\'s module boundaries rule skipped this file: no project graph is cached yet (a fresh clone or worktree), so the lint passed without checking dependencies between projects. Run `nx show projects` once (through the package manager, as the project runs Nx) and lint the file again.';
  if (!notes.includes(note)) notes.push(note);
}
