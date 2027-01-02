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
import { changedFiles, shellQuote, shCheck, tryGit } from '../lib/run.mjs';
import { classify } from './known-failures.mjs';
import { ownBase } from '../lib/branch-start.mjs';
import { isUnchecked } from '../lib/unchecked.mjs';
import { missingBrowser, NO_BROWSER } from './affected/missing-browser.mjs';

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

// File lists are split so that one command line stays under what the shell takes (cmd.exe: 8,191 characters), as in
// the exit gate (hooks/exit-gate/checks.mjs).
const LINE_MAX = process.platform === 'win32' ? 7800 : 100000;
function parts(cmd, own) {
  const quoted = own.map(shellQuote);
  if (!cmd.includes('{files}')) return [quoted];
  const room = Math.max(200, LINE_MAX - cmd.replaceAll('{files}', '').length);
  const out = [[]];
  let len = 0;
  for (const q of quoted) {
    if (out.at(-1).length && len + q.length + 1 > room) { out.push([]); len = 0; }
    out.at(-1).push(q); len += q.length + 1;
  }
  return out;
}

// Runs the affectedTests of `files`, grouped as above (push.mjs, before a push a PR pipeline checks: a test that fails
// there costs a pipeline round trip). Each command gets at most `each` ms and all of them `total` ms (8 minutes by
// default, so the push stays under the 10 minutes a Bash call may take); a command with no time left, or one that ran
// out of it, is named in `skipped`. A failure whose every error line the person accepted (known-failures.mjs)
// passes, as in the exit gate. A browser-mode run that failed only because no browser is installed here
// (affected/missing-browser.mjs) is skipped too, not a failure: the PR pipeline installs its browsers and runs it.
// Returns { ran, failures, accepted, skipped, why }: `skipped` names the commands, `why` maps each to its reason.
export const TEST_BUDGET = 480000;
export function runAffectedTests({ root, config, files, each = TEST_BUDGET, total = TEST_BUDGET, now = Date.now }) {
  const groups = affectedGroups(config, files, 'affectedTests');
  const deadline = now() + total;
  const ran = []; const failures = []; const accepted = []; const skipped = []; const why = {};
  const skip = (cmd, reason) => { skipped.push(cmd); why[cmd] = reason; };
  for (const [cmd, own] of groups) {
    ran.push(cmd);
    for (const part of parts(cmd, own)) {
      const left = deadline - now();
      if (left < 15000) { skip(cmd, 'no time left'); break; }
      const r = shCheck(cmd.replaceAll('{files}', part.join(' ')), root, Math.min(each, left));
      if (r.ok) continue;
      if (/\bETIMEDOUT\b/.test(r.output)) { skip(cmd, 'did not finish in time'); break; }
      if (missingBrowser(r.output)) { skip(cmd, NO_BROWSER); break; }
      let k = null;
      try { k = classify(root, cmd, r.output); } catch {}
      if (k && !k.unknown.length) { accepted.push(...k.matched); continue; }
      const out = String(r.output || '');
      failures.push(`$ ${fill(cmd, own)}\n${out.length > 2500 ? `...${out.slice(-2500)}` : out}`);
      break;
    }
  }
  return { ran, failures, accepted, skipped, why };
}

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
