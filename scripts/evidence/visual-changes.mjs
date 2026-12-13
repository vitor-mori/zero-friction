#!/usr/bin/env node
// Lists the files changed against a base that count as a visual change (evidence.visualChangeGlobs).
// Usage: visual-changes.mjs [--base <ref>] [--json]. Exit 0 when there is a visual change, 1 when there is none.
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { evidenceSettings, visualFiles } from '../lib/evidence.mjs';
import { tryGit } from '../lib/run.mjs';

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  const base = typeof flags.base === 'string' ? flags.base : (config.gitHost?.baseBranch || 'main');
  const changed = new Set([
    ...(tryGit(['diff', '--name-only', `${base}...HEAD`], root) || '').split('\n'),
    ...(tryGit(['diff', '--name-only', 'HEAD'], root) || '').split('\n'),
    ...(tryGit(['ls-files', '--others', '--exclude-standard'], root) || '').split('\n'),
  ].filter(Boolean));
  const files = visualFiles([...changed], evidenceSettings(config));
  console.log(flags.json ? JSON.stringify({ base, visual: files.length > 0, files }, null, 2) : files.length ? `Visual change in:\n${files.join('\n')}` : 'No visual change: the test results are the proof.');
  process.exit(files.length ? 0 : 1);
}
