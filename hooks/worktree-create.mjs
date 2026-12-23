#!/usr/bin/env node
// WorktreeCreate: creates the worktree, copies .worktreeinclude files, assigns a slot and ports, runs install and,
// when the project uses codegraph, builds the worktree's index. Plugins the main checkout installed with project or
// local scope are installed again from the worktree, since Claude Code records those installs per folder. Prints only the worktree path on stdout; everything
// else goes to stderr.
// The branch is the worktree's name (worktree.branchPrefix in front, empty by default). A new branch starts from
// the remote: when the name is already published (origin/<name>, or origin/<worktree.remotePrefix><name>), from
// that branch, tracking it; otherwise from the remote's default branch after a fetch. worktree.base "head" keeps
// the older start from the local HEAD; with no remote or no network the start is HEAD and stderr says so.
import fs from 'node:fs';
import path from 'node:path';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput } from '../scripts/lib/hookio.mjs';
import { loadConfig, gitRoot } from '../scripts/lib/config.mjs';
import { spawnSync } from 'node:child_process';
import { git, tryGit, sh } from '../scripts/lib/run.mjs';
import { matches } from '../scripts/lib/glob.mjs';
import { portsFor, nextSlot, writeSlot } from '../scripts/lib/worktrees.mjs';
import { addonsConfig } from '../scripts/setup/addons.mjs';
import { readBase } from '../scripts/lib/worktree-base.mjs';
import { canonicalPath, repeatInstalls } from '../scripts/lib/plugin-scope.mjs';

export { portsFor, nextSlot };

// git with a time limit, for the network calls (a slow or absent network must not hang the hook).
function gitNet(args, cwd, timeout = 60000) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] });
  return r.status === 0 ? (r.stdout || '').trim() : null;
}

// The remote's default branch: origin/HEAD when git knows it, else gitHost.baseBranch, else main.
export function defaultBranch(root, config) {
  const head = tryGit(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], root);
  if (head) return head.replace(/^origin\//, '');
  return config.gitHost?.baseBranch || 'main';
}

// The local branch a new worktree builds on instead of the remote, or null: the base set with worktree-base.mjs
// (a delivery branch whose blocks get their own worktrees, or an issue branch named on purpose), else, for a
// worktree made from inside another linked worktree, that worktree's own branch (a sub-worktree of a plan).
export function localBase(root, config) {
  const set = readBase(root);
  if (set) return { ref: set.ref, why: `the base set with worktree-base.mjs (${set.ref})` };
  const gitFile = path.join(root, '.git');
  const linked = fs.existsSync(gitFile) && fs.statSync(gitFile).isFile();
  const branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], root);
  if (linked && branch && branch !== 'HEAD' && ![config.gitHost?.baseBranch, defaultBranch(root, config)].includes(branch)) return { ref: branch, why: `the branch of the worktree it was made from (${branch})` };
  return null;
}

// Where a new branch starts: { ref, upstream?, note?, from? }. Never throws: falls back to HEAD with a note.
// Order: worktree.base "head"; the branch already published under this name (resuming an issue); a local base
// (localBase above); the remote's default branch after a fetch.
export function startPoint(root, name, config, net = gitNet) {
  const wtc = config.worktree || {};
  if (wtc.base === 'head') return { ref: 'HEAD' };
  const local = localBase(root, config);
  if (!tryGit(['remote', 'get-url', 'origin'], root)) return local ? { ref: local.ref, from: local.why } : { ref: 'HEAD', note: 'no origin remote; started from HEAD' };
  const candidates = [...new Set([name, `${wtc.remotePrefix || ''}${name}`])];
  const published = net(['ls-remote', '--heads', 'origin', ...candidates], root, 30000);
  if (published === null) return local ? { ref: local.ref, from: local.why } : { ref: 'HEAD', note: 'could not reach origin; started from HEAD' };
  const found = candidates.find((c) => published.split('\n').some((l) => l.endsWith(`refs/heads/${c}`)));
  if (!found && local) return { ref: local.ref, from: local.why };
  const target = found || defaultBranch(root, config);
  if (net(['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${target}:refs/remotes/origin/${target}`], root) === null) return { ref: 'HEAD', note: `could not fetch origin/${target}; started from HEAD` };
  if (found) return { ref: `origin/${found}`, upstream: `origin/${found}` };
  // Local commits the remote does not have stay out of the worktree: say so, since the person may expect them.
  const ahead = Number(tryGit(['rev-list', '--count', `origin/${target}..HEAD`], root) || 0);
  return { ref: `origin/${target}`, ...(ahead ? { note: `started from origin/${target}; ${ahead} local commit(s) on HEAD are not in it (worktree.base "head" starts from HEAD)` } : {}) };
}

// The worktree's code graph, built when the project uses codegraph (an index in the main checkout, or
// worktree.codegraph true); worktree.codegraph false turns it off.
export function wantsIndex(root, config) {
  const own = config.worktree?.codegraph;
  if (own === false) return false;
  if (own === true) return true;
  return addonsConfig(config).codegraph.enabled !== false && fs.existsSync(path.join(root, '.codegraph'));
}
function buildIndex(wt) {
  let r = sh('codegraph init --yes', wt, 300000);
  if (!r.ok && /unknown (option|argument)|unexpected argument/i.test(r.output)) r = sh('codegraph init', wt, 300000);
  if (!r.ok) process.stderr.write(`zero-friction: codegraph init failed in ${wt} (${r.output.trim().split('\n').slice(-1)[0] || `exit ${r.code}`}); the worktree works without the index.\n`);
  return r.ok;
}

function walk(dir, root, outList) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules'].includes(e.name) || (e.name === 'worktrees' && dir.endsWith('.claude'))) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, root, outList); else outList.push(path.relative(root, p).split(path.sep).join('/'));
  }
}

// Files git ignores (the only ones a new worktree lacks), listed by git itself so large ignored folders cost no
// JavaScript walk. node_modules and other worktrees are left out. Falls back to a walk when git cannot list them.
function ignoredFiles(root) {
  const out = tryGit(['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', '.', ':(exclude,glob)**/node_modules/**', ':(exclude).claude/worktrees'], root);
  if (out == null) { const all = []; walk(root, root, all); return all; }
  return out.split('\0').filter(Boolean);
}

// The files named in .worktreeinclude (gitignore-style patterns) that git ignores, as Claude Code's own
// worktrees copy them: a tracked file is already in the worktree, an untracked one that is not ignored is not copied.
export function includedFiles(root) {
  const f = path.join(root, '.worktreeinclude');
  if (!fs.existsSync(f)) return [];
  const patterns = fs.readFileSync(f, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!patterns.length) return [];
  const hit = (rel, p) => {
    const anchored = p.startsWith('/'); const q = p.replace(/^\//, '').replace(/\/$/, '');
    if (rel === q || rel.startsWith(q + '/')) return true;
    if (matches(q, rel)) return true;
    return !anchored && !q.includes('/') && (matches(`**/${q}`, rel) || rel.split('/').slice(0, -1).includes(q));
  };
  return ignoredFiles(root).filter((rel) => patterns.some((p) => hit(rel, p)));
}

export function createWorktree(name, cwd) {
  let startNoteFor = '';
  if (!/^[\w.-]+$/.test(name)) throw new Error(`Invalid worktree name: ${name}`);
  const root = gitRoot(cwd);
  if (!root) throw new Error(`Not a git repository: ${cwd}`);
  const { config } = loadConfig(root);
  const dir = path.join(root, '.claude', 'worktrees');
  let wt = path.join(dir, name);
  if (fs.existsSync(path.join(wt, '.git'))) return canonicalPath(wt);
  fs.mkdirSync(dir, { recursive: true });
  const branch = `${config.worktree?.branchPrefix || ''}${name}`;
  const exists = tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], root);
  if (exists) {
    const elsewhere = (tryGit(['worktree', 'list', '--porcelain'], root) || '').split('\n\n').find((b) => b.includes(`branch refs/heads/${branch}\n`) || b.endsWith(`branch refs/heads/${branch}`));
    if (elsewhere) throw new Error(`branch ${branch} is already checked out in ${elsewhere.split('\n')[0].replace(/^worktree /, '')}; pick another worktree name`);
    git(['worktree', 'add', wt, branch], root);
  } else {
    const start = startPoint(root, name, config);
    if (start.note) process.stderr.write(`zero-friction: ${start.note}.\n`);
    if (start.from) process.stderr.write(`zero-friction: ${branch} starts from ${start.from}.\n`);
    startNoteFor = start.note || '';
    git(['worktree', 'add', '--no-track', '-b', branch, wt, start.ref], root);
    if (start.upstream) tryGit(['branch', '--set-upstream-to', start.upstream, branch], root);
  }

  // One spelling of the folder from here on: the path printed for the session, the plugin install record and the
  // codegraph index all use the folder as the disk spells it.
  wt = canonicalPath(wt);
  for (const rel of includedFiles(root)) {
    const dest = path.join(wt, rel);
    if (fs.existsSync(dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, rel), dest);
  }
  writeSlot(root, wt, config, { note: startNoteFor });
  if (config.worktree?.install) {
    const r = sh(config.worktree.install, wt, 600000);
    process.stderr.write(r.output);
    if (!r.ok) process.stderr.write(`zero-friction: install failed in ${wt}; the worktree exists but dependencies may be missing.\n`);
  }
  // Plugins installed with project or local scope are recorded per folder, so the worktree gets its own install.
  if (config.worktree?.plugins !== false) repeatInstalls(root, wt);
  if (wantsIndex(root, config)) buildIndex(wt);
  return wt;
}

if (isMain(import.meta.url)) {
  // Hook mode reads JSON on stdin; CLI mode (used by workflow agents) takes --name.
  const cli = process.argv.indexOf('--name');
  const input = cli > 0 ? { name: process.argv[cli + 1], cwd: process.cwd() } : readInput();
  try {
    const wt = createWorktree(input.name || input.worktree_name || `wt-${process.pid}`, input.cwd || process.cwd());
    process.stdout.write(wt + '\n');
  } catch (e) {
    process.stderr.write(`zero-friction: ${e.message}\n`);
    process.exit(1);
  }
}
