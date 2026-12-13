#!/usr/bin/env node
// PostToolUse on Edit/Write/MultiEdit: format and lint only the edited file.
import path from 'node:path';
import fs from 'node:fs';
import { readInput, tail } from '../scripts/lib/hookio.mjs';
import { loadConfig, configFor } from '../scripts/lib/config.mjs';
import { matches } from '../scripts/lib/glob.mjs';
import { sh, shellQuote } from '../scripts/lib/run.mjs';

export function commandsFor(map, rel) {
  return Object.entries(map || {}).filter(([glob]) => matches(glob, rel)).map(([, cmd]) => cmd);
}

const input = readInput();
const file = input.tool_input?.file_path || input.tool_input?.notebook_path;
if (!file) process.exit(0);
const cwd = input.cwd || process.cwd();
const abs = path.resolve(cwd, file);
if (!fs.existsSync(abs)) process.exit(0);
const { root, configured, config } = loadConfig(path.dirname(abs));
if (!configured) process.exit(0);
const rel = path.relative(root, abs).split(path.sep).join('/');
if (rel.startsWith('..') || rel.startsWith('.zero-friction/')) process.exit(0);

const own = configFor(config, rel, matches).commands;
for (const cmd of own.formatFile) sh(cmd.replaceAll('{file}', shellQuote(rel)), root);
const failures = [];
for (const cmd of own.lintFile) {
  const r = sh(cmd.replaceAll('{file}', shellQuote(rel)), root);
  if (!r.ok) failures.push(`$ ${cmd.replaceAll('{file}', rel)}\n${tail(r.output, 2000)}`);
}
if (failures.length) {
  process.stderr.write(`Lint failed for ${rel}. Fix it before moving on:\n${failures.join('\n\n')}\n`);
  process.exit(2);
}
