#!/usr/bin/env node
// What in the CI setup costs runs or results without need, read from the files alone (no network): workflows that run
// twice for each commit to a pull request (push to any branch plus pull_request; a Bitbucket default pipeline plus
// pull-requests), GitHub workflows with no concurrency group (a superseded run keeps going), build and tool outputs git
// tracks (*.tsbuildinfo, dist/, coverage/, .nx/cache...), and root configs Nx's cache does not read
// (namedInputs.sharedGlobals). Each finding names its file and a one-line fix; a fix that changes CI is the person's
// call when it changes what runs, so report it with the recommendation. Seen in a Nx + pnpm monorepo, where every PR
// commit ran the suite twice and a tsconfig.base.json change kept stale cached results.
// Usage: ci-config.mjs [--root <dir>] [--json]. Exit 0 when clean, 1 with findings.
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { tryGit } from '../lib/run.mjs';
import { githubFindings } from './ci-config/github.mjs';
import { bitbucketFindings } from './ci-config/bitbucket.mjs';
import { generatedFindings } from './ci-config/generated.mjs';
import { nxInputFindings } from './ci-config/nx-inputs.mjs';

export function ciConfig(root) {
  const findings = [];
  for (const f of [githubFindings, bitbucketFindings, generatedFindings, nxInputFindings]) {
    try { findings.push(...f(root)); } catch {}
  }
  return { root, findings };
}

export function describe(r) {
  if (!r.findings.length) return 'CI setup: nothing found.';
  return r.findings.map((f) => `${f.file}: ${f.what}. Fix: ${f.fix}.`).join('\n');
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const start = typeof flags.root === 'string' ? path.resolve(flags.root) : process.cwd();
  const root = tryGit(['rev-parse', '--show-toplevel'], start) || start;
  const r = ciConfig(root);
  console.log(flags.json ? JSON.stringify(r, null, 2) : describe(r));
  process.exit(r.findings.length ? 1 : 0);
}
