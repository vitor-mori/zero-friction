#!/usr/bin/env node
// Takes the plugin's delivery folders (.zero-friction/deliveries: plans, block files, reviews, evidence kept there)
// out of the tree, for a project whose plans travel in the PR (deliveriesInGit with deliveriesOnMerge "pipeline") and
// must not stay on the base branch. Meant for the pipeline that runs after a merge, where the plugin is not installed:
// it imports nothing but Node's own modules, so setup copies it as it is into the repository
// (.zero-friction/bin/strip-deliveries.mjs, with --install) and the pipeline runs that copy.
//
//   strip-deliveries.mjs [--dry-run] [--branch <name>] [--commit "<message>"] [--json]
//   strip-deliveries.mjs --install [--dry-run] | --installed
//
// It removes only the tracked files under .zero-friction/deliveries/, from the index and the working tree
// (git rm -r), never any other path. Without --commit the removal stays staged, so a release commit that the same step
// makes next (a version bump) carries it; --commit commits those paths alone (other staged changes stay staged).
// It never pushes: the pipeline pushes with its own credentials (put [skip ci] in the message so the push does not
// start the pipeline again). --branch acts only when the branch being built is that one (the checked-out branch, or
// BITBUCKET_BRANCH, GITHUB_REF_NAME or CI_COMMIT_BRANCH when the checkout is detached), so the step can sit in a
// pipeline shared by every branch.
// Exit 0: removed, nothing to remove, another branch, or a dry run; 1: git failed; 2: usage or not a git repository.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const DELIVERIES = '.zero-friction/deliveries';
export const INSTALLED = '.zero-friction/bin/strip-deliveries.mjs';
const SELF = fileURLToPath(import.meta.url);

const git = (args, cwd) => spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

export function gitRoot(cwd = process.cwd()) {
  const r = git(['rev-parse', '--show-toplevel'], cwd);
  return r.status === 0 ? r.stdout.trim() : null;
}

// The tracked files under the deliveries folder, as git spells them (forward slashes, relative to the root).
export function trackedDeliveries(root) {
  const r = git(['ls-files', '-z', '--', DELIVERIES], root);
  if (r.status !== 0) throw new Error(`git ls-files failed: ${(r.stderr || '').trim()}`);
  return r.stdout.split('\0').filter((f) => f && (f === DELIVERIES || f.startsWith(`${DELIVERIES}/`)));
}

// The branch being built: the checked-out branch, or the CI's own variable when the checkout is detached.
export function currentBranch(root, env = process.env) {
  const r = git(['symbolic-ref', '--quiet', '--short', 'HEAD'], root);
  if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  return env.BITBUCKET_BRANCH || env.GITHUB_REF_NAME || env.CI_COMMIT_BRANCH || '';
}

export function strip(root, { dryRun = false, branch = '', commit = '', env = process.env } = {}) {
  const building = currentBranch(root, env);
  if (branch && building !== branch) return { action: 'skipped', reason: `building ${building || 'no branch'}, not ${branch}`, files: [] };
  const files = trackedDeliveries(root);
  if (!files.length) return { action: 'none', files };
  if (dryRun) return { action: 'would-remove', files, commit: !!commit };
  const rm = git(['rm', '-r', '-q', '--', DELIVERIES], root);
  if (rm.status !== 0) throw new Error(`git rm failed: ${(rm.stderr || '').trim()}`);
  if (!commit) return { action: 'staged', files };
  // Only the delivery paths go into this commit: a pathspec commit takes those paths and leaves the rest staged.
  const c = git(['commit', '-q', '-m', commit, '--', DELIVERIES], root);
  if (c.status !== 0) throw new Error(`git commit failed: ${(c.stderr || c.stdout || '').trim()}`);
  return { action: 'committed', files, commit: git(['rev-parse', 'HEAD'], root).stdout.trim() };
}

// The copy the pipeline runs: this file, byte for byte, at .zero-friction/bin/strip-deliveries.mjs.
export function installState(root, source = SELF) {
  const target = path.join(root, INSTALLED);
  const want = fs.readFileSync(source, 'utf8');
  if (!fs.existsSync(target)) return { target: INSTALLED, state: 'missing' };
  return { target: INSTALLED, state: fs.readFileSync(target, 'utf8') === want ? 'current' : 'outdated' };
}

export function install(root, { dryRun = false, source = SELF } = {}) {
  const before = installState(root, source);
  if (before.state === 'current' || dryRun) return { ...before, written: false };
  const target = path.join(root, INSTALLED);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
  return { ...before, written: true };
}

function parse(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) return null;
    const [k, v] = a.slice(2).split(/=(.*)/s);
    if (['dry-run', 'json', 'install', 'installed'].includes(k)) flags[k] = true;
    else if (['branch', 'commit'].includes(k)) {
      const value = v !== undefined ? v : argv[++i];
      if (value === undefined || value === '') return null;
      flags[k] = value;
    } else return null;
  }
  return flags;
}

const isMain = () => { try { return fs.realpathSync(SELF) === fs.realpathSync(process.argv[1]); } catch { return false; } };

if (isMain()) {
  const usage = 'Usage: strip-deliveries.mjs [--dry-run] [--branch <name>] [--commit "<message>"] [--json] | --install [--dry-run] | --installed';
  // Asking for help is no usage error.
  if (process.argv.slice(2).some((a) => a === '--help' || a === '-h')) { console.log(usage); process.exit(0); }
  const flags = parse(process.argv.slice(2));
  if (!flags) { console.error(usage); process.exit(2); }
  const root = gitRoot();
  if (!root) { console.error('Not inside a git repository.'); process.exit(2); }
  const say = (v, text) => console.log(flags.json ? JSON.stringify(v, null, 2) : text);
  try {
    if (flags.install || flags.installed) {
      const r = flags.installed ? installState(root) : install(root, { dryRun: !!flags['dry-run'] });
      const text = r.written ? `Wrote ${r.target} (${r.state === 'missing' ? 'new' : 'it was outdated'}); commit it with the pipeline step that runs it.`
        : r.state === 'current' ? `${r.target} is current.` : `${r.target} is ${r.state}${flags.installed ? '' : ' (dry run: nothing written)'}.`;
      say(r, text);
      process.exit(flags.installed && r.state !== 'current' ? 1 : 0);
    }
    const r = strip(root, { dryRun: !!flags['dry-run'], branch: flags.branch || '', commit: flags.commit || '' });
    const n = r.files.length;
    const text = r.action === 'skipped' ? `Nothing done: ${r.reason}.`
      : r.action === 'none' ? `No delivery folder in git (${DELIVERIES}).`
        : r.action === 'would-remove' ? `Would remove ${n} file(s) under ${DELIVERIES}${r.commit ? ' and commit them' : ' (staged, not committed)'}:\n${r.files.join('\n')}`
          : r.action === 'staged' ? `Removed ${n} file(s) under ${DELIVERIES}; the removal is staged for the next commit.`
            : `Removed ${n} file(s) under ${DELIVERIES} in commit ${r.commit.slice(0, 12)}; push it from the pipeline.`;
    say(r, text);
    process.exit(0);
  } catch (e) { console.error(e.message); process.exit(1); }
}
