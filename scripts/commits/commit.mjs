#!/usr/bin/env node
// Commits the staged work in the project's convention and landing style. The message is checked first.
// With commits.command set, the project's own commit script runs instead (it decides how to amend).
// With commits.landing "single" the branch holds one commit: the first call creates it, later calls amend it.
// Usage:
//   commit.mjs --file <message> [--amend auto|yes|no] [--dry-run] [--json]
//   commit.mjs squash --file <message> [--dry-run]   joins every commit since the base into one
//   commit.mjs count [--json]                        commits since the base; exit 1 when "single" and more than one
// Never passes --no-verify: a hook that rejects the message is fixed by rewriting the message.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { tryGit, sh, shellQuote } from '../lib/run.mjs';
import { ownBase } from '../lib/branch-start.mjs';
import { resolve, checkMessage, scopesFor } from './commit-convention.mjs';

// Commits on the current branch that its base does not have. The base is where the branch started, as recorded when
// the plugin created it (a worktree started from DEV-1006 does not count DEV-1006's commit as its own), else the
// merge-base with gitHost.baseBranch.
export function branchCommits(root, config) {
  const base = ownBase(root, config);
  if (!base) return { base: null, commits: [] };
  const out = tryGit(['rev-list', '--reverse', `${base}..HEAD`], root) || '';
  return { base, commits: out.split('\n').filter(Boolean) };
}

// What a commit with this message would do: { action: 'commit'|'amend'|'command', errors, command? }.
export function planCommit(root, config, message, { amend = 'auto' } = {}) {
  const r = resolve(root, config);
  const errors = checkMessage(message, { convention: r.convention, settings: r.settings, scopes: scopesFor(config, r) });
  if (r.settings.command) return { action: 'command', command: r.settings.command, errors, landing: r.settings.landing };
  const { commits } = branchCommits(root, config);
  const single = r.settings.landing === 'single';
  let action = 'commit';
  if (amend === 'yes' || (amend === 'auto' && single && commits.length >= 1)) action = 'amend';
  const notes = [];
  if (single && commits.length > 1) notes.push(`the branch has ${commits.length} commits and this project lands one: run "commit.mjs squash --file <message>" first`);
  return { action, errors, landing: r.settings.landing, commits: commits.length, notes };
}

// Whether `squash` may join the branch's commits: { ok, base, commits, head, problem }. It refuses with something
// staged (it would go into the joined commit unseen) and with fewer than two commits of the branch's own (nothing to
// join; a reset onto a wrong base would only rewrite the message).
export function squashPlan(root, config) {
  const { base, commits } = branchCommits(root, config);
  const head = tryGit(['rev-parse', 'HEAD'], root);
  if (!base) return { ok: false, base, commits, head, problem: 'No base to squash onto (no recorded start and gitHost.baseBranch not found).' };
  if (tryGit(['diff', '--cached', '--quiet'], root) === null) return { ok: false, base, commits, head, problem: 'Staged changes differ from HEAD: commit or unstage them first, so the joined commit holds only the branch\'s commits.' };
  if (commits.length < 2) return { ok: false, base, commits, head, problem: `The branch has ${commits.length} commit(s) of its own since ${base.slice(0, 8)}: nothing to join.` };
  return { ok: true, base, commits, head };
}

export function gateSingle(root, config) {
  const landing = resolve(root, config).settings.landing;
  if (landing !== 'single') return null;
  const { commits } = branchCommits(root, config);
  return commits.length > 1 ? `the branch has ${commits.length} commits and commits.landing is "single": join them with "commit.mjs squash --file <message>"` : null;
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'dry-run']);
  const { root, config } = loadConfig();
  const say = (obj, text) => { console.log(flags.json ? JSON.stringify(obj, null, 2) : text); };
  if (_[0] === 'count') {
    const { base, commits } = branchCommits(root, config);
    const problem = gateSingle(root, config);
    say({ base, commits: commits.length, problem }, problem || `${commits.length} commit(s) since the base`);
    process.exit(problem ? 1 : 0);
  }
  const file = typeof flags.file === 'string' ? path.resolve(flags.file) : '';
  if (!file || !fs.existsSync(file)) { console.error('Usage: commit.mjs [squash] --file <message file> [--amend auto|yes|no] [--dry-run] [--json] | count'); process.exit(2); }
  const message = fs.readFileSync(file, 'utf8');
  if (_[0] === 'squash') {
    const p = squashPlan(root, config);
    if (!p.ok) { console.error(p.problem); process.exit(1); }
    const { base, commits, head } = p;
    const r = resolve(root, config);
    const errors = checkMessage(message, { convention: r.convention, settings: r.settings, scopes: scopesFor(config, r) });
    if (errors.length) { console.error(errors.map((e) => `- ${e}`).join('\n')); process.exit(1); }
    if (flags['dry-run']) { say({ squash: commits.length, base, head }, `Would join ${commits.length} commit(s) since ${base.slice(0, 8)} into one.`); process.exit(0); }
    if (tryGit(['reset', '--soft', base], root) === null) { console.error('git reset --soft failed.'); process.exit(3); }
    // git sets ORIG_HEAD to the tip before the reset: the way back while nothing else moved it.
    const back = `git reset --soft ${head}`;
    const c = sh(`git commit -F ${shellQuote(file)}`, root);
    process.stdout.write(c.output);
    if (!c.ok) { console.error(`The commit failed; the changes stay staged. Read the hook output above. The commits before the squash end at ${head} (ORIG_HEAD): ${back} brings them back.`); process.exit(3); }
    console.log(`Joined ${commits.length} commit(s) into one. The published branch needs a push with --force (push.mjs --force). The commits before the squash end at ${head} (ORIG_HEAD); ${back} brings them back.`);
    process.exit(0);
  }
  const amend = ['auto', 'yes', 'no'].includes(flags.amend) ? flags.amend : 'auto';
  const plan = planCommit(root, config, message, { amend });
  if (plan.errors.length) { console.error(plan.errors.map((e) => `- ${e}`).join('\n')); process.exit(1); }
  if (flags['dry-run']) { say(plan, `Would ${plan.action === 'command' ? `run ${plan.command}` : plan.action}.${plan.notes?.length ? ` Note: ${plan.notes.join('; ')}.` : ''}`); process.exit(0); }
  const cmd = plan.action === 'command' ? plan.command.replaceAll('{file}', shellQuote(file))
    : `git commit ${plan.action === 'amend' ? '--amend ' : ''}-F ${shellQuote(file)}`;
  const c = sh(cmd, root, 300000);
  process.stdout.write(c.output);
  if (!c.ok) { console.error('The commit failed. Fix what the output says (never --no-verify) and run again.'); process.exit(3); }
  for (const n of plan.notes || []) console.error(`Note: ${n}.`);
  process.exit(0);
}
