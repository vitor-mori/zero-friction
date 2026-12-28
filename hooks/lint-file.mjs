#!/usr/bin/env node
// PostToolUse on Edit/Write/MultiEdit: format and lint only the edited file.
import path from 'node:path';
import fs from 'node:fs';
import { readInput, tail, out } from '../scripts/lib/hookio.mjs';
import { loadConfig, configFor } from '../scripts/lib/config.mjs';
import { matches } from '../scripts/lib/glob.mjs';
import { shCheck, shellQuote } from '../scripts/lib/run.mjs';
import { recordWrite } from '../scripts/lib/session-work.mjs';

// hooks.json gives this hook 120 seconds; each command gets what is left (a formatter and a linter that each took
// the full 120 seconds let Claude Code kill the hook with nothing reported).
const DEADLINE = Math.floor(Date.now() - process.uptime() * 1000) + 110000;
const input = readInput();
const cwd = input.cwd || process.cwd();
// One call can write several files (a Codex apply_patch): each one is formatted and linted.
// The exit gate checks each agent on the files it wrote (session-work.mjs).
try { recordWrite(input.session_id, input.agent_id, input.files.map((f) => path.resolve(cwd, f))); } catch {}
const failures = [];
const notes = [];
for (const file of input.files) failures.push(...lintOne(path.resolve(cwd, file)));
if (failures.length) {
  process.stderr.write(`Lint failed. Fix it before moving on:\n${[...notes, ...failures].join('\n\n')}\n`);
  process.exit(2);
}
if (notes.length) out({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: notes.join('\n') } });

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
