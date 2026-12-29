#!/usr/bin/env node
// The affected checks and tests of a change, grouped by command: each changed file runs the commands of its project
// (a project's own list, or the top-level one), and a command shared by several projects runs once with all their
// files. The exit gate and run-delivery's check step use the same grouping.
//   affected.mjs [--root <dir>] [--base <ref>] [--json]
// --base defaults to where the branch's own work starts (lib/branch-start.mjs); a named base counts from its
// merge-base with HEAD. Deleted files, Markdown and the
// paths no check reads (agent tooling, the plugin's own folders) are left out, as in the exit gate. Prints each command with {files} filled in; --json gives
// { root, base, files, checks: [{ command, files, run }], tests: [...] }.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, configFor } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { changedFiles, shellQuote, tryGit } from '../lib/run.mjs';
import { ownBase } from '../lib/branch-start.mjs';
import { isUnchecked } from '../lib/unchecked.mjs';

// The files the checks look at: changed, still on disk, not Markdown, not a path no check reads (lib/unchecked.mjs:
// .zero-friction/, .claude/ and the other agents' folders, paths.unchecked).
export function checkedFiles(root, files, config = {}) {
  return files.filter((f) => !isUnchecked(config, f) && !f.endsWith('.md') && fs.existsSync(path.join(root, f)));
}

// Map of command → files, for the commands each file's project lists under `kind` (affectedChecks or affectedTests).
export function affectedGroups(config, files, kind = 'affectedChecks') {
  const groups = new Map();
  for (const f of files) {
    const v = configFor(config, f, matches).commands[kind];
    for (const cmd of (Array.isArray(v) ? v : v ? [v] : [])) {
      if (!groups.has(cmd)) groups.set(cmd, []);
      groups.get(cmd).push(f);
    }
  }
  return groups;
}

const fill = (cmd, files) => cmd.replaceAll('{files}', files.map(shellQuote).join(' '));

export function affected(root, config, { base } = {}) {
  // A named base counts from where this branch left it, so commits the base gained since are not this change.
  const from = base ? (tryGit(['merge-base', base, 'HEAD'], root) || base) : ownBase(root, config);
  const files = checkedFiles(root, changedFiles(root, config.gitHost?.baseBranch || 'main', from), config);
  const list = (kind) => [...affectedGroups(config, files, kind)].map(([command, own]) => ({ command, files: own, run: fill(command, own) }));
  return { root, base: from, files, checks: list('affectedChecks'), tests: list('affectedTests') };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  try {
    const { root, configured, config } = loadConfig(typeof flags.root === 'string' ? path.resolve(flags.root) : process.cwd());
    if (!configured) { console.error('zero-friction is not set up here (.zero-friction/config.json is missing).'); process.exit(2); }
    const r = affected(root, config, { base: typeof flags.base === 'string' ? flags.base : undefined });
    if (flags.json) console.log(JSON.stringify(r));
    else if (!r.checks.length && !r.tests.length) console.log(`No affected checks or tests for ${r.files.length} changed file(s) since ${r.base}.`);
    else for (const c of [...r.checks, ...r.tests]) console.log(c.run);
  } catch (e) { console.error(e.message); process.exit(1); }
}
