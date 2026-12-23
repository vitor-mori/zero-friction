// Creating a worktree: used by the WorktreeCreate hook (Claude Code) and by wt.mjs (any agent or person).
// Creates the worktree, copies .worktreeinclude files, assigns a slot and ports, runs install and,
// when the project uses codegraph, builds the worktree's index. Plugins the main checkout installed with project or
// local scope are installed again from the worktree, since Claude Code records those installs per folder. Prints only the worktree path on stdout; everything
// else goes to stderr.
// The branch is the worktree's name (worktree.branchPrefix in front, empty by default). A new branch starts from
// the remote: when the name is already published (origin/<name>, or origin/<worktree.remotePrefix><name>), from
// that branch, tracking it; otherwise from the remote's default branch after a fetch. worktree.base "head" keeps
// the older start from the local HEAD; with no remote or no network the start is HEAD and stderr says so.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, gitRoot } from './config.mjs';
import { spawnSync } from 'node:child_process';
import { git, tryGit, sh } from './run.mjs';
import { matches } from './glob.mjs';
import { portsFor, nextSlot, writeSlot } from './worktrees.mjs';
import { addonsConfig } from '../setup/addons.mjs';
import { readBase, staleBase } from './worktree-base.mjs';
import { canonicalPath, repeatInstalls } from './plugin-scope.mjs';
import { worktreesDir, worktreeDirs, mainCheckoutRoot, isInside } from './worktree-paths.mjs';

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
export function buildIndex(wt) {
  let r = sh('codegraph init --yes', wt, 300000);
  if (!r.ok && /unknown (option|argument)|unexpected argument/i.test(r.output)) r = sh('codegraph init', wt, 300000);
  if (!r.ok) process.stderr.write(`zero-friction: codegraph init failed in ${wt} (${r.output.trim().split('\n').slice(-1)[0] || `exit ${r.code}`}); the worktree works without the index.\n`);
  return r.ok;
}

function walk(dir, root, outList, skip) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (['.git', 'node_modules'].includes(e.name) || skip.includes(p)) continue;
    if (e.isDirectory()) walk(p, root, outList, skip); else outList.push(path.relative(root, p).split(path.sep).join('/'));
  }
}

// The worktree folders inside the repository (relative, forward slashes), left out of copies and listings.
export function worktreeExcludes(root, config = {}) {
  return worktreeDirs(root, config).filter((d) => isInside(d, root)).map((d) => path.relative(root, d).split(path.sep).join('/'));
}

// Files git ignores (the only ones a new worktree lacks), listed by git itself so large ignored folders cost no
// JavaScript walk. node_modules and other worktrees are left out. Falls back to a walk when git cannot list them.
function ignoredFiles(root, config = {}) {
  const ex = worktreeExcludes(root, config);
  const out = tryGit(['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', '.', ':(exclude,glob)**/node_modules/**', ...ex.map((d) => `:(exclude)${d}`)], root);
  if (out == null) { const all = []; walk(root, root, all, ex.map((d) => path.join(root, d))); return all; }
  return out.split('\0').filter(Boolean);
}

// The files named in .worktreeinclude (gitignore-style patterns) that git ignores, as Claude Code's own
// worktrees copy them: a tracked file is already in the worktree, an untracked one that is not ignored is not copied.
export function includedFiles(root, config = {}) {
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
  return ignoredFiles(root, config).filter((rel) => patterns.some((p) => hit(rel, p)));
}

// Keeps a worktree folder inside the repository out of git status, as Claude Code's .claude/worktrees is.
function excludeDir(main, dir) {
  if (!isInside(dir, main)) return;
  const common = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], main);
  if (!common) return;
  const line = `/${path.relative(main, dir).split(path.sep).join('/')}/`;
  const exclude = path.join(common, 'info', 'exclude');
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  const cur = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
  if (!cur.split('\n').includes(line)) fs.appendFileSync(exclude, `${cur && !cur.endsWith('\n') ? '\n' : ''}${line}\n`);
}

// The worktree folder for a name: in worktree.dir, next to the main checkout's other worktrees (a worktree made
// from inside another one goes there too, not inside it).
export function worktreePath(cwd, name, config) {
  const root = gitRoot(cwd) || cwd;
  return path.join(worktreesDir(mainCheckoutRoot(root), config || loadConfig(root).config), name);
}

// A start named on purpose (wt.mjs create --base): a local branch, a remote one (origin/<ref>) or any commit.
function namedStart(root, ref) {
  if (tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${ref}`], root)) return { ref, from: `--base ${ref}` };
  if (tryGit(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${ref}`], root)) return { ref: `origin/${ref}`, upstream: `origin/${ref}`, from: `--base origin/${ref}` };
  if (tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root)) return { ref, from: `--base ${ref}` };
  throw new Error(`--base ${ref}: no such branch or commit (git fetch first for a remote branch)`);
}

export function createWorktree(name, cwd, { base } = {}) {
  let startNoteFor = '';
  if (!/^[\w.-]+$/.test(name)) throw new Error(`Invalid worktree name: ${name}`);
  const root = gitRoot(cwd);
  if (!root) throw new Error(`Not a git repository: ${cwd}`);
  const { config } = loadConfig(root);
  const main = mainCheckoutRoot(root);
  const dir = worktreesDir(main, config);
  let wt = path.join(dir, name);
  if (fs.existsSync(path.join(wt, '.git'))) return canonicalPath(wt);
  fs.mkdirSync(dir, { recursive: true });
  excludeDir(main, dir);
  const branch = `${config.worktree?.branchPrefix || ''}${name}`;
  const exists = tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], root);
  if (exists) {
    const elsewhere = (tryGit(['worktree', 'list', '--porcelain'], root) || '').split('\n\n').find((b) => b.includes(`branch refs/heads/${branch}\n`) || b.endsWith(`branch refs/heads/${branch}`));
    if (elsewhere) {
      const at = elsewhere.split('\n')[0].replace(/^worktree /, '');
      throw new Error(`branch ${branch} is already checked out in ${at}; ${path.basename(at) === name ? `move it with wt.mjs move ${name}, or ` : ''}pick another worktree name`);
    }
    git(['worktree', 'add', wt, branch], root);
  } else {
    const start = base ? namedStart(root, base) : startPoint(root, name, config);
    const stale = base ? null : staleBase(root);
    if (stale) process.stderr.write(`zero-friction: ${stale}.\n`);
    if (start.note) process.stderr.write(`zero-friction: ${start.note}.\n`);
    if (start.from) process.stderr.write(`zero-friction: ${branch} starts from ${start.from}.\n`);
    startNoteFor = [start.note, stale].filter(Boolean).join('; ');
    git(['worktree', 'add', '--no-track', '-b', branch, wt, start.ref], root);
    if (start.upstream) tryGit(['branch', '--set-upstream-to', start.upstream, branch], root);
  }

  // One spelling of the folder from here on: the path printed for the session, the plugin install record and the
  // codegraph index all use the folder as the disk spells it.
  wt = canonicalPath(wt);
  prepareWorktree(root, wt, config, { note: startNoteFor });
  return wt;
}

// worktree.install: a command, or "auto" for the lockfile's own frozen install (dependencies exactly as the main
// checkout has them, never a new resolution). Empty: no install.
export function installCommandFor(wt, setting) {
  if (setting !== 'auto') return setting || '';
  const has = (f) => fs.existsSync(path.join(wt, f));
  if (has('pnpm-lock.yaml')) return 'pnpm install --frozen-lockfile';
  if (has('bun.lock') || has('bun.lockb')) return 'bun install --frozen-lockfile';
  if (has('yarn.lock')) return has('.yarnrc.yml') ? 'yarn install --immutable' : 'yarn install --frozen-lockfile';
  if (has('package-lock.json') || has('npm-shrinkwrap.json')) return 'npm ci';
  return '';
}

// Everything a new worktree needs besides the checkout: the ignored files .worktreeinclude names, a slot with its
// ports, the install command, the plugins installed per folder and the code graph. Also used for a worktree that
// another tool made (Codex app, Gemini CLI --worktree), with `external` naming that tool: it keeps the slot it has.
export function prepareWorktree(root, wt, config, { note = '', external = '' } = {}) {
  for (const rel of includedFiles(root, config)) {
    const dest = path.join(wt, rel);
    if (fs.existsSync(dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, rel), dest);
  }
  // A worktree keeps the slot it has: its servers may already run on those ports.
  const file = path.join(wt, '.zf-slot');
  let slot;
  try { slot = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  if (!slot) slot = writeSlot(root, wt, config, { note, external });
  else if (external && slot.external !== external) {
    const { adopted, ...rest } = slot;
    slot = { ...rest, external };
    fs.writeFileSync(file, JSON.stringify(slot, null, 2) + '\n');
  }
  const install = installCommandFor(wt, config.worktree?.install);
  if (install) {
    const r = sh(install, wt, 600000);
    process.stderr.write(r.output);
    if (!r.ok) process.stderr.write(`zero-friction: install failed in ${wt}; the worktree exists but dependencies may be missing.\n`);
  }
  // Plugins installed with project or local scope are recorded per folder, so the worktree gets its own install.
  const plugins = config.worktree?.plugins !== false ? repeatInstalls(root, wt) : [];
  const indexed = wantsIndex(root, config) ? buildIndex(wt) : null;
  return { slot: slot.slot, ports: slot.ports, plugins, indexed };
}
