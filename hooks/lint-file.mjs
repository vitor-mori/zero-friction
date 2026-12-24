#!/usr/bin/env node
// PostToolUse on Edit/Write/MultiEdit: format and lint only the edited file.
import path from 'node:path';
import fs from 'node:fs';
import { readInput, tail } from '../scripts/lib/hookio.mjs';
import { loadConfig, configFor } from '../scripts/lib/config.mjs';
import { matches } from '../scripts/lib/glob.mjs';
import { sh, shellQuote } from '../scripts/lib/run.mjs';
import { recordWrite } from '../scripts/lib/session-work.mjs';

const input = readInput();
const cwd = input.cwd || process.cwd();
// One call can write several files (a Codex apply_patch): each one is formatted and linted.
// The exit gate checks each agent on the files it wrote (session-work.mjs).
try { recordWrite(input.session_id, input.agent_id, input.files.map((f) => path.resolve(cwd, f))); } catch {}
const failures = [];
for (const file of input.files) failures.push(...lintOne(path.resolve(cwd, file)));
if (failures.length) {
  process.stderr.write(`Lint failed. Fix it before moving on:\n${failures.join('\n\n')}\n`);
  process.exit(2);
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
  for (const cmd of own.formatFile) sh(cmd.replaceAll('{file}', shellQuote(rel)), root);
  const failed = [];
  for (const cmd of own.lintFile) {
    const r = sh(cmd.replaceAll('{file}', shellQuote(rel)), root);
    if (!r.ok) failed.push(`$ ${cmd.replaceAll('{file}', rel)}\n${tail(r.output, 2000)}`);
  }
  return failed;
}
