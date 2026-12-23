// Where the next worktrees start, when not from the remote: a local branch named on purpose, such as a delivery
// branch whose blocks each get their own worktree, or an issue branch a session on the base branch wants to build on.
// The marker sits in git's own folder (shared by every worktree, never tracked) and expires, so a forgotten one
// cannot redirect worktrees made days later.
import fs from 'node:fs';
import path from 'node:path';
import { tryGit } from './run.mjs';

export const MAX_AGE_HOURS = 24;

function file(root) {
  const common = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], root);
  return common ? path.join(common, 'zero-friction-worktree-base.json') : null;
}

export function setBase(root, ref, { by = '', now = Date.now() } = {}) {
  const f = file(root);
  if (!f) throw new Error('not a git repository');
  if (!tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${ref}`], root)) throw new Error(`no local branch ${ref}`);
  const data = { ref, by, at: new Date(now).toISOString() };
  fs.writeFileSync(f, JSON.stringify(data, null, 2) + '\n');
  return data;
}

// The base in effect: { ref, by, at } when set, fresh and the branch still exists; otherwise null.
export function readBase(root, now = Date.now()) {
  const f = file(root);
  if (!f || !fs.existsSync(f)) return null;
  try {
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!d.ref || now - Date.parse(d.at) > MAX_AGE_HOURS * 3600e3) return null;
    if (!tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${d.ref}`], root)) return null;
    return d;
  } catch { return null; }
}

// Clears the base; with `ref`, only when it points there (closing one delivery leaves another's base alone).
export function clearBase(root, ref) {
  const f = file(root);
  if (!f || !fs.existsSync(f)) return false;
  try { if (ref && JSON.parse(fs.readFileSync(f, 'utf8')).ref !== ref) return false; } catch {}
  fs.rmSync(f, { force: true });
  return true;
}
