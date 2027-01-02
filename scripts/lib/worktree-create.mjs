// Creating a worktree: used by the WorktreeCreate hook (Claude Code) and by wt.mjs (any agent or person).
// Creates the worktree, copies .worktreeinclude files, assigns a slot and ports, runs install and,
// when the project uses codegraph, builds the worktree's index. Plugins the main checkout installed with project or
// local scope are installed again from the worktree, since Claude Code records those installs per folder. Prints only the worktree path on stdout; everything
// else goes to stderr.
// The branch is the worktree's name (worktree.branchPrefix in front, empty by default). A new branch starts from
// the remote: when the name is already published (origin/<name>, or origin/<worktree.remotePrefix><name>), from
// that branch, tracking it; otherwise from the remote's default branch after a fetch. worktree.base "head" keeps
// the older start from the local HEAD; with no remote or no network the start is HEAD and stderr says so.
// The ref a new branch started from is recorded in git config (branch-start.mjs), so commit, push and integrate count
// the branch's own commits from there, not from gitHost.baseBranch. Claude Code's trust of the checkout it was made
// from is given to the new folder. A checkout that was never set up (no .zero-friction/config.json, such as master)
// takes the config of the branch the worktree starts from.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, loadConfigFromRef, gitRoot, projectConfigFile } from './config.mjs';
import { git, tryGit, gitNet, sh, zList, excludeLocally } from './run.mjs';
import { matches } from './glob.mjs';
import { portsFor, nextSlot, writeSlot, warmNxGraph } from './worktrees.mjs';
import { addonsConfig } from '../setup/addons.mjs';
import { readBase, staleBase } from './worktree-base.mjs';
import { canonicalPath, repeatInstalls } from './plugin-scope.mjs';
import { worktreesDir, worktreeDirs, mainCheckoutRoot, isInside, listWorktreeEntries, linkedWorktreeOf } from './worktree-paths.mjs';
import { recordStart, currentBranch } from './branch-start.mjs';
import { copyTrust } from './claude-trust.mjs';

export { portsFor, nextSlot };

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
  const linked = !!linkedWorktreeOf(root);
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
  if (net(['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${target}:refs/remotes/origin/${target}`], root) === null) {
    // The last fetch's copy of the branch is closer to it than HEAD (resuming an issue from HEAD would fork it).
    const known = tryGit(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${target}^{commit}`], root);
    if (!known) return { ref: 'HEAD', note: `could not fetch origin/${target}; started from HEAD` };
    const note = `could not fetch origin/${target}; started from the copy of the last fetch, which may be behind the remote`;
    return found ? { ref: `origin/${found}`, upstream: `origin/${found}`, resume: true, note } : { ref: `origin/${target}`, note };
  }
  if (found) return { ref: `origin/${found}`, upstream: `origin/${found}`, resume: true };
  // Local commits the remote does not have stay out of the worktree: say so, since the person may expect them.
  const ahead = Number(tryGit(['rev-list', '--count', `origin/${target}..HEAD`], root) || 0);
  return { ref: `origin/${target}`, ...(ahead ? { note: `started from origin/${target}; ${ahead} local commit(s) on HEAD are not in it (worktree.base "head" starts from HEAD)` } : {}) };
}

// Whether a new worktree's start is the person's own code: HEAD, a local branch, the remote's default branch or
// gitHost.baseBranch (merged work), or a published branch whose commits past the default branch are all by this
// machine's git user. Anything else (someone else's pushed branch, a commit on no local branch) is code nobody here
// reviewed: the worktree gets no install (worktree.install runs the project's scripts) and no copy of Claude Code's
// trust, so its first session asks for trust as any new folder does.
export function ownStart(root, ref, config = {}) {
  if (!ref || ref === 'HEAD') return true;
  const defaults = [...new Set([defaultBranch(root, config), config.gitHost?.baseBranch || 'main'])];
  if (tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${ref}`], root)) return true;
  const remote = ref.match(/^origin\/(.+)$/);
  if (remote && defaults.includes(remote[1])) return true;
  const base = defaults.map((b) => `refs/remotes/origin/${b}`).find((r) => tryGit(['rev-parse', '--verify', '--quiet', r], root)) || defaults.map((b) => `refs/heads/${b}`).find((r) => tryGit(['rev-parse', '--verify', '--quiet', r], root));
  if (!remote) {
    // A commit: the person's own when a local branch holds it.
    return !!tryGit(['branch', '--contains', ref, '--format=%(refname)'], root);
  }
  const me = (tryGit(['config', 'user.email'], root) || '').toLowerCase();
  if (!me || !base) return false;
  const authors = (tryGit(['log', '--format=%ae', `${base}..${ref}`], root) || '').split('\n').filter(Boolean).map((a) => a.toLowerCase());
  return authors.every((a) => a === me);
}

// Git options that keep the repository's hooks from running: a relative core.hooksPath (.husky, .githooks) is read from
// the checked out branch itself, so someone else's post-checkout would run before anyone read it.
export const hooksOff = (own) => (own ? [] : ['-c', 'core.hooksPath=/dev/null']);

// The worktree's code graph, built when the project uses codegraph (an index in the main checkout, or
// worktree.codegraph true); worktree.codegraph false turns it off.
export function wantsIndex(root, config) {
  const own = config.worktree?.codegraph;
  if (own === false) return false;
  if (own === true) return true;
  return addonsConfig(config).codegraph.enabled !== false && fs.existsSync(path.join(root, '.codegraph'));
}
export function buildIndex(wt, timeoutMs = 300000) {
  const start = Date.now();
  let r = sh('codegraph init --yes', wt, timeoutMs);
  const left = timeoutMs - (Date.now() - start);
  if (!r.ok && left > 5000 && /unknown (option|argument)|unexpected argument/i.test(r.output)) r = sh('codegraph init', wt, left);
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

// Files git ignores (the only ones a new worktree lacks) under the pathspecs `specs`, listed by git itself so large
// ignored folders cost no JavaScript walk. node_modules and other worktrees are left out. Falls back to a walk when
// git cannot list them.
function ignoredFiles(root, config = {}, specs = ['.']) {
  const ex = worktreeExcludes(root, config);
  const out = tryGit(['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', ...specs, ':(exclude,glob)**/node_modules/**', ...ex.map((d) => `:(exclude)${d}`)], root);
  if (out == null) { const all = []; walk(root, root, all, ex.map((d) => path.join(root, d))); return all; }
  return zList(out);
}

// git pathspecs that hold at least every file a .worktreeinclude pattern names, so git lists only those and not
// every ignored file of the repository (dist, .nx/cache: hundreds of thousands in a monorepo). The pattern itself
// still decides which of them are copied. A pattern with no slash but a trailing one matches at any depth, as in
// .gitignore; one with a slash is relative to the repository. A pattern git's globs cannot say ({a,b}, a backslash)
// asks for everything.
export function includePathspecs(patterns) {
  const out = [];
  for (const p of patterns) {
    const q = p.replace(/^!/, '').replace(/^\//, '').replace(/\/+$/, '');
    if (!q || /[{}\\]/.test(q)) return ['.'];
    const at = p.replace(/^!/, '').startsWith('/') || q.includes('/') ? q : `**/${q}`;
    out.push(`:(glob)${at}`, `:(glob)${at}/**`);
  }
  return [...new Set(out)];
}

// The files named in .worktreeinclude (gitignore-style patterns) that git ignores, as Claude Code's own
// worktrees copy them: a tracked file is already in the worktree, an untracked one that is not ignored is not copied.
export function includedFiles(root, config = {}) {
  const f = path.join(root, '.worktreeinclude');
  if (!fs.existsSync(f)) return [];
  const patterns = fs.readFileSync(f, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!patterns.length) return [];
  const hit = (rel, p) => {
    const anchored = p.startsWith('/'); const q = p.replace(/^\//, '').replace(/\/$/, '');
    if (rel === q || rel.startsWith(q + '/')) return true;
    if (matches(q, rel)) return true;
    return !anchored && !q.includes('/') && (matches(`**/${q}`, rel) || rel.split('/').slice(0, -1).includes(q));
  };
  return ignoredFiles(root, config, includePathspecs(patterns)).filter((rel) => patterns.some((p) => hit(rel, p)));
}

// Keeps a worktree folder inside the repository out of git status, as Claude Code's .claude/worktrees is.
function excludeDir(main, dir) {
  if (!isInside(dir, main)) return;
  excludeLocally(main, `/${path.relative(main, dir).split(path.sep).join('/')}/`);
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

// The config a new worktree is made with. The checkout's own file when it has one; else the file of the ref the
// worktree will start from when that is known without the network (--base, or the local base), so branchPrefix,
// remotePrefix and install follow the project even from a checkout where the plugin was never set up. Returns
// { config, from } with from null when no file was found yet (createWorktree then reads the new worktree's own file).
export function configForNew(root, { base } = {}) {
  const loaded = loadConfig(root);
  if (loaded.configured) return { config: loaded.config, from: 'checkout' };
  let probe = null;
  if (base) { try { probe = namedStart(root, base).ref; } catch { probe = null; } }
  else probe = localBase(root, loaded.config)?.ref || null;
  const fromRef = probe ? loadConfigFromRef(root, probe) : null;
  if (fromRef?.configured) return { config: fromRef.config, from: probe };
  return { config: loaded.config, from: null };
}

// What to record as the start of a new branch: { ref, commit } or null.
// Resuming a published branch records the local base when there is one (its merge-base with the published branch),
// else nothing (the published branch's own start is unknown; the counting falls back to gitHost.baseBranch).
function startRecord(root, start, config) {
  if (start.resume) {
    const local = localBase(root, config);
    const mb = local && tryGit(['merge-base', local.ref, start.ref], root);
    return mb ? { ref: local.ref, commit: mb } : null;
  }
  if (start.ref === 'HEAD') {
    const sha = tryGit(['rev-parse', 'HEAD'], root);
    return sha ? { ref: currentBranch(root) || sha, commit: sha } : null;
  }
  return { ref: start.ref };
}

// `deadline` (epoch ms): the steps share it (hooks.json gives WorktreeCreate 900 seconds), so the network calls, the
// install and the code graph together end before Claude Code stops the hook. open-pr.mjs passes `branch` (the pull
// request's own, instead of the name with its prefix), `own` (whose code it is, when the git host said) and install false.
export function createWorktree(name, cwd, { base, branch: as, own: said, install = true, deadline = Date.now() + 840000 } = {}) {
  let startNoteFor = '';
  if (!/^[\w.-]+$/.test(name)) throw new Error(`Invalid worktree name: ${name}`);
  const root = gitRoot(cwd);
  if (!root) throw new Error(`Not a git repository: ${cwd}`);
  let { config, from: configFrom } = configForNew(root, { base });
  if (configFrom && configFrom !== 'checkout') process.stderr.write(`zero-friction: ${root} has no .zero-friction/config.json; using the one on ${configFrom}.\n`);
  const main = mainCheckoutRoot(root);
  const dir = worktreesDir(main, config);
  let wt = path.join(dir, name);
  if (fs.existsSync(path.join(wt, '.git'))) return canonicalPath(wt);
  fs.mkdirSync(dir, { recursive: true });
  excludeDir(main, dir);
  const branch = as || `${config.worktree?.branchPrefix || ''}${name}`;
  const exists = tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], root);
  // Whether the worktree's code, and the config read from a ref, are the person's own (ownStart).
  let own = said ?? (configFrom === null || configFrom === 'checkout' || ownStart(root, configFrom, config));
  if (exists) {
    const elsewhere = listWorktreeEntries(root).find((e) => e.branch === branch);
    if (elsewhere) {
      const at = elsewhere.path;
      throw new Error(`branch ${branch} is already checked out in ${at}; ${path.basename(at) === name ? `move it with wt.mjs move ${name}, or ` : ''}pick another worktree name`);
    }
    git([...hooksOff(own), 'worktree', 'add', wt, branch], root);
  } else {
    const start = base ? { ...namedStart(root, base), resume: !!as } : startPoint(root, name, config);
    const stale = base ? null : staleBase(root);
    if (stale) process.stderr.write(`zero-friction: ${stale}.\n`);
    if (start.note) process.stderr.write(`zero-friction: ${start.note}.\n`);
    if (start.from) process.stderr.write(`zero-friction: ${branch} starts from ${start.from}.\n`);
    startNoteFor = [start.note, stale].filter(Boolean).join('; ');
    if (!(said ?? ownStart(root, start.ref, config))) own = false;
    const rec = startRecord(root, start, config);
    git([...hooksOff(own), 'worktree', 'add', '--no-track', '-b', branch, wt, start.ref], root);
    if (start.upstream) tryGit(['branch', '--set-upstream-to', start.upstream, branch], root);
    if (rec) { try { recordStart(root, branch, rec.ref, rec.commit); } catch { /* without a record the counting falls back to gitHost.baseBranch */ } }
  }

  // One spelling of the folder from here on: the path printed for the session, the plugin install record and the
  // codegraph index all use the folder as the disk spells it.
  wt = canonicalPath(wt);
  // Still no config: the new worktree's own checkout may have one (it started from a branch set up for the plugin).
  if (!configFrom && fs.existsSync(projectConfigFile(wt))) {
    try { config = loadConfig(wt).config; configFrom = 'worktree'; } catch (e) { process.stderr.write(`zero-friction: ${e.message}\n`); }
  }
  if (!own) process.stderr.write(`zero-friction: ${branch} starts from code pushed by someone else (not on a local branch, the default branch or by ${tryGit(['config', 'user.email'], root) || 'this git user'}): the project's install and Claude Code's trust were not given to ${wt}. Read the change first; then run the install there yourself (the session in it asks for trust once).\n`);
  if (!configFrom) process.stderr.write(`zero-friction: no .zero-friction/config.json in ${root} or on the branch ${branch} starts from, so the project's install (worktree.install) and ports (worktree.ports) were skipped: the worktree got the plugin's default ports and no install. Set the project up with setting-up-projects, or start the worktree from a branch that has it (wt.mjs create ${name} --base <branch>).\n`);
  // A worktree outside a trusted folder has no trust of its own in Claude Code; give it the trust of the checkout it
  // was made from, as wt.mjs move carries it.
  try {
    if (own && copyTrust([root, main], wt) === 'copied') process.stderr.write(`zero-friction: Claude Code's trust of ${root === main ? root : `${root} (or ${main})`} given to ${wt}.\n`);
  } catch { /* trust is a convenience: the session can still ask for it */ }
  prepareWorktree(root, wt, config, { note: startNoteFor, install: own && install, deadline });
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
// `install: false` skips worktree.install (a start that is not the person's own code, ownStart); `deadline` bounds the
// install and the code graph, and a step with under 15 seconds left is skipped with a note.
export function prepareWorktree(root, wt, config, { note = '', external = '', install: runInstall = true, deadline = Infinity } = {}) {
  const left = () => deadline - Date.now();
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
  const install = runInstall ? installCommandFor(wt, config.worktree?.install) : '';
  if (install && left() < 15000) process.stderr.write(`zero-friction: no time left for the install (${install}) in ${wt}; run it there.\n`);
  else if (install) {
    const r = sh(install, wt, Math.min(600000, left() - 10000));
    process.stderr.write(r.output);
    if (!r.ok) process.stderr.write(`zero-friction: install failed in ${wt}; the worktree exists but dependencies may be missing.\n`);
    // Nx's boundaries lint rule skips itself until the project graph is cached, so a new worktree warms it once.
    if (r.ok && left() >= 15000) { const g = warmNxGraph(wt, { timeoutMs: Math.min(120000, left() - 10000) }); if (g.note) process.stderr.write(`${g.note}\n`); }
  }
  // Plugins installed with project or local scope are recorded per folder, so the worktree gets its own install.
  const plugins = config.worktree?.plugins !== false ? repeatInstalls(root, wt) : [];
  const indexed = wantsIndex(root, config) ? (left() < 15000 ? (process.stderr.write(`zero-friction: no time left for the code graph in ${wt}; codegraph init there builds it.\n`), null) : buildIndex(wt, Math.min(300000, left() - 5000))) : null;
  return { slot: slot.slot, ports: slot.ports, plugins, indexed };
}
