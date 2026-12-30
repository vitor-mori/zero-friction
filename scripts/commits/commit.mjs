#!/usr/bin/env node
// Commits the staged work in the project's convention and landing style. The message is checked first.
// With commits.command set, the project's own commit script runs instead (it decides how to amend).
// With commits.landing "single" the branch holds one commit: the first call creates it, later calls amend it.
// Usage:
//   commit.mjs --file <message> [--amend auto|yes|no] [--dry-run] [--json]
//   commit.mjs squash [--file <message>] [--dry-run]   joins every commit since the base into one; without --file the
//     message is the branch's first commit's, with the change lines of the later ones (squashMessage)
//   commit.mjs count [--json]                        commits since the base; exit 1 when "single" and more than one
// Never passes --no-verify: a hook that rejects the message is fixed by rewriting the message.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, PLUGIN_ROOT } from '../lib/config.mjs';
import { tryGit, sh, shellQuote } from '../lib/run.mjs';
import { ownBase } from '../lib/branch-start.mjs';
import { resolve, checkMessage, scopesFor, changeLineRegex } from './commit-convention.mjs';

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
  if (single && commits.length > 1) notes.push(`the branch has ${commits.length} commits and this project lands one: run "commit.mjs squash" first (the first commit's message with the later change lines; --file for another)`);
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

// The message of the one commit a squash makes, without a message file: the branch's first commit's (the one the
// landing style kept amending), with each change line of the later commits it lacks, after its last change line
// (else before its footers, else at the end). Commits added by hand after the first (a fix-up, a merge of review
// fixes) then land in the convention's message, not in a new one.
export function squashMessage(root, config, commits) {
  if (!commits.length) return '';
  const first = (tryGit(['log', '-1', '--format=%B', commits[0]], root) || '').replace(/\s+$/, '');
  const tpl = resolve(root, config).settings.changeLines;
  if (!tpl) return `${first}\n`;
  const rx = changeLineRegex(tpl);
  const lines = first.split('\n');
  const have = new Set(lines.filter((l) => rx.test(l)).map((l) => l.trim()));
  const extra = [];
  for (const c of commits.slice(1)) {
    for (const l of (tryGit(['log', '-1', '--format=%B', c], root) || '').split('\n')) {
      const t = l.trim();
      if (rx.test(t) && !have.has(t)) { have.add(t); extra.push(t); }
    }
  }
  if (!extra.length) return `${first}\n`;
  const lastChange = lines.map((l, i) => (rx.test(l) ? i : -1)).filter((i) => i >= 0).at(-1);
  let at = lastChange !== undefined ? lastChange + 1 : lines.length;
  if (lastChange === undefined) {
    // Before the trailing footers (Refs: KEY-1, BREAKING CHANGE: ...), after a blank line.
    let i = lines.length;
    while (i > 1 && /^([\w-]+|BREAKING CHANGE): \S/.test(lines[i - 1])) i--;
    if (i < lines.length && i > 1 && lines[i - 1] === '') { at = i - 1; extra.unshift(''); }
    else { at = lines.length; extra.unshift(''); }
  }
  lines.splice(at, 0, ...extra);
  return `${lines.join('\n')}\n`;
}

// Commits of the branch whose author is not the one this checkout commits as (git config user.email): a squash would
// fold someone else's work into a commit under the message of the first, so it waits for the person.
export function foreignCommits(root, commits) {
  const me = (tryGit(['config', 'user.email'], root) || '').toLowerCase();
  if (!me) return [];
  return commits.filter((c) => (tryGit(['log', '-1', '--format=%ae', c], root) || '').toLowerCase() !== me);
}

// Whether any of the commits is on a remote already (a squash then needs a push with a lease).
export const published = (root, commits) => !!commits.length && !!(tryGit(['branch', '-r', '--contains', commits[0]], root) || '').trim();

export function gateSingle(root, config) {
  const landing = resolve(root, config).settings.landing;
  if (landing !== 'single') return null;
  const { commits } = branchCommits(root, config);
  if (commits.length <= 1) return null;
  const foreign = foreignCommits(root, commits);
  const cmd = `node "${PLUGIN_ROOT}/scripts/delivery/push.mjs" --squash`;
  return `the branch has ${commits.length} commits and commits.landing is "single": ${foreign.length
    ? `${foreign.length} of them by another author (${foreign.slice(0, 3).map((c) => c.slice(0, 8)).join(', ')}), so ask the person before joining them with \`${cmd}\``
    : `run \`${cmd}\` (it joins them with commit.mjs squash, under the first commit's message with the later change lines, then pushes${published(root, commits) ? ' with a lease, since the old commits are on the remote' : ''})`}`;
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
  let file = typeof flags.file === 'string' ? path.resolve(flags.file) : '';
  if (_[0] === 'squash') {
    const p = squashPlan(root, config);
    if (!p.ok) { console.error(p.problem); process.exit(1); }
    const { base, commits, head } = p;
    // Without --file, the convention's message from the branch's own commits (squashMessage), in a temporary file.
    if (!file) {
      const text = squashMessage(root, config, commits);
      file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zf-squash-')), 'message.txt');
      fs.writeFileSync(file, text);
    }
    if (!fs.existsSync(file)) { console.error(`No message file at ${file}.`); process.exit(2); }
    const message = fs.readFileSync(file, 'utf8');
    const r = resolve(root, config);
    const errors = checkMessage(message, { convention: r.convention, settings: r.settings, scopes: scopesFor(config, r) });
    if (errors.length) { console.error(`${errors.map((e) => `- ${e}`).join('\n')}${flags.file ? '' : '\nThe first commit\'s message does not follow the convention: write one and run commit.mjs squash --file <message>.'}`); process.exit(1); }
    if (flags['dry-run']) { say({ squash: commits.length, base, head, message }, `Would join ${commits.length} commit(s) since ${base.slice(0, 8)} into one.`); process.exit(0); }
    if (tryGit(['reset', '--soft', base], root) === null) { console.error('git reset --soft failed.'); process.exit(3); }
    // git sets ORIG_HEAD to the tip before the reset: the way back while nothing else moved it.
    const back = `git reset --soft ${head}`;
    const c = sh(`git commit -F ${shellQuote(file)}`, root);
    process.stdout.write(c.output);
    if (!c.ok) { console.error(`The commit failed; the changes stay staged. Read the hook output above. The commits before the squash end at ${head} (ORIG_HEAD): ${back} brings them back.`); process.exit(3); }
    console.log(`Joined ${commits.length} commit(s) into one. The published branch needs a push with --force (push.mjs --force). The commits before the squash end at ${head} (ORIG_HEAD); ${back} brings them back.`);
    process.exit(0);
  }
  if (!file || !fs.existsSync(file)) { console.error('Usage: commit.mjs --file <message file> [--amend auto|yes|no] [--dry-run] [--json] | squash [--file <message file>] [--dry-run] | count'); process.exit(2); }
  const message = fs.readFileSync(file, 'utf8');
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
