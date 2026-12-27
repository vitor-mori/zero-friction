// Where worktrees live and which checkout a path belongs to. Works for worktrees anywhere on disk, not only under
// .claude/worktrees: the checkout is read from the .git file git writes in every linked worktree, so no git process
// is needed (hooks call this on every write).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tryGit } from './run.mjs';

// Claude Code's own place, and the default. Other agents (Codex, Gemini CLI) and the remote session pickers that
// hide dot folders are served better by a folder outside the repository: worktree.dir.
export const DEFAULT_DIR = '.claude/worktrees';
const LEGACY_MARKER = `${path.sep}.claude${path.sep}worktrees${path.sep}`;

function isFile(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }

// The checkout that holds `p`: { top, main, linked }. `top` is the folder with the .git entry; `main` is the main
// checkout (the same folder unless `top` is a linked worktree). Null outside git. A submodule (.git file pointing
// into .git/modules) is its own main checkout.
export function checkoutOf(p) {
  let dir = path.resolve(p);
  for (;;) {
    const dotGit = path.join(dir, '.git');
    if (isDir(dotGit)) return { top: dir, main: dir, linked: false };
    if (isFile(dotGit)) {
      const m = fs.readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+?)\s*$/m);
      if (!m) return { top: dir, main: dir, linked: false };
      const gitdir = path.resolve(dir, m[1]);
      let common = null;
      const cd = path.join(gitdir, 'commondir');
      if (isFile(cd)) common = path.resolve(gitdir, fs.readFileSync(cd, 'utf8').trim());
      else if (path.basename(path.dirname(gitdir)) === 'worktrees') common = path.dirname(path.dirname(gitdir));
      if (!common) return { top: dir, main: dir, linked: false };
      return { top: dir, main: path.basename(common) === '.git' ? path.dirname(common) : common, linked: true };
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// The main checkout of a path inside any worktree of the repository, or the path itself. A path under
// .claude/worktrees/<name> answers without reading the disk, so it also works for folders not created yet.
export function mainCheckoutRoot(root) {
  const abs = path.resolve(root);
  const i = abs.indexOf(LEGACY_MARKER);
  if (i >= 0) return abs.slice(0, i);
  const c = checkoutOf(abs);
  return c ? c.main : abs;
}

// The folder of the checkout that holds `p`: a linked worktree's own folder, or the main checkout. The path itself
// outside git. Where a session works, so where its delivery plans live.
export function checkoutRoot(p) {
  const c = checkoutOf(p);
  return c ? c.top : path.resolve(p);
}

// A path in one spelling for comparing: absolute, forward slashes, no trailing slash, and lower case on Windows and
// macOS, whose file systems ignore letter case.
export function normPath(p, platform = process.platform) {
  const s = path.resolve(String(p)).replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
  return platform === 'win32' || platform === 'darwin' ? s.toLowerCase() : s;
}

// True when two paths name the same folder: separators and a trailing slash ignored, and letter case on Windows and
// macOS, where git and the shell can spell the same folder differently (c:/Dev and C:\Dev\). False when one is empty.
export function samePath(a, b, platform = process.platform) {
  return !!a && !!b && normPath(a, platform) === normPath(b, platform);
}

// The worktrees git lists for the repository that holds `root`, the main checkout first: [{ path, head, branch,
// detached, bare, locked, prunable }]. `branch` is the short name (null when detached); `locked` and `prunable` are
// false or the reason git gives (true when it gives none). Empty outside git.
export function listWorktreeEntries(root) {
  const out = tryGit(['worktree', 'list', '--porcelain'], root) || '';
  return out.split(/\n\s*\n/).filter((b) => b.startsWith('worktree ')).map((b) => {
    const e = { path: '', head: null, branch: null, detached: false, bare: false, locked: false, prunable: false };
    for (const line of b.split('\n')) {
      const [key, ...rest] = line.split(' ');
      const value = rest.join(' ');
      if (key === 'worktree') e.path = path.resolve(value);
      else if (key === 'HEAD') e.head = value;
      else if (key === 'branch') e.branch = value.replace(/^refs\/heads\//, '');
      else if (key === 'detached') e.detached = true;
      else if (key === 'bare') e.bare = true;
      else if (key === 'locked' || key === 'prunable') e[key] = value || true;
    }
    return e;
  });
}

// The worktree's own folder inside git's (<common>/worktrees/<name>), read from its .git file; null for a main
// checkout or outside git. Holds the worktree's HEAD, index and logs/HEAD.
export function worktreeGitDir(wt) {
  try {
    const m = fs.readFileSync(path.join(wt, '.git'), 'utf8').match(/^gitdir:\s*(.+?)\s*$/m);
    return m ? path.resolve(wt, m[1]) : null;
  } catch { return null; }
}

// Every checkout of the repository that holds `root`: the main one first, then the linked worktrees git knows.
export function allCheckouts(root) {
  const main = mainCheckoutRoot(root);
  const out = [];
  for (const p of [main, ...linkedWorktrees(main)]) if (!out.some((o) => samePath(o, p))) out.push(path.resolve(p));
  return out;
}

// The linked worktree that holds `p` (its top folder), or null in a main checkout or outside git.
export function linkedWorktreeOf(p) {
  const c = checkoutOf(p);
  return c && c.linked ? c.top : null;
}

// The folder new worktrees go in: worktree.dir, relative to the main checkout, with {repo} replaced by the main
// checkout's folder name and a leading ~ by the home folder. Default .claude/worktrees.
export function worktreesDir(root, config = {}) {
  const main = mainCheckoutRoot(root);
  let d = String(config.worktree?.dir || DEFAULT_DIR).replace(/\{repo\}/g, path.basename(main));
  if (d === '~' || d.startsWith('~/') || d.startsWith('~\\')) d = path.join(os.homedir(), d.slice(1));
  return path.resolve(main, d);
}

export function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

// The linked worktrees git knows for this repository (the main checkout left out), wherever they are.
export function linkedWorktrees(root) {
  return listWorktreeEntries(root).slice(1).map((e) => e.path).filter((p) => fs.existsSync(p));
}

// The folders that may hold the plugin's worktrees: the configured one and, when it moved, the old default, so
// worktrees made before the change are still found, swept and read.
export function worktreeDirs(root, config = {}) {
  const main = mainCheckoutRoot(root);
  return [...new Set([worktreesDir(main, config), path.join(main, '.claude', 'worktrees')])];
}
