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

export function setBase(root, ref, { by = '', now = Date.now(), hours = MAX_AGE_HOURS } = {}) {
  const f = file(root);
  if (!f) throw new Error('not a git repository');
  if (!tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${ref}`], root)) throw new Error(`no local branch ${ref}`);
  if (!(Number(hours) > 0)) throw new Error(`hours must be a positive number, not ${hours}`);
  const data = { ref, by, at: new Date(now).toISOString(), ...(Number(hours) !== MAX_AGE_HOURS ? { hours: Number(hours) } : {}) };
  fs.writeFileSync(f, JSON.stringify(data, null, 2) + '\n');
  return data;
}

// The base in effect: { ref, by, at } when set, fresh and the branch still exists; otherwise null.
export function readBase(root, now = Date.now()) {
  const f = file(root);
  if (!f || !fs.existsSync(f)) return null;
  try {
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!d.ref || now - Date.parse(d.at) > (d.hours || MAX_AGE_HOURS) * 3600e3) return null;
    if (!tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${d.ref}`], root)) return null;
    return d;
  } catch { return null; }
}

// Why a base that was set is not used any more, or null: expired, or its branch is gone. New worktrees say it, so a
// base that vanished (the first DEV-1006 worktree started from the remote) is never silent.
export function staleBase(root, now = Date.now()) {
  const f = file(root);
  if (!f || !fs.existsSync(f) || readBase(root, now)) return null;
  try {
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!d.ref) return null;
    const hours = d.hours || MAX_AGE_HOURS;
    if (now - Date.parse(d.at) > hours * 3600e3) return `the base ${d.ref} set at ${d.at} expired after ${hours} h (worktree-base.mjs set ${d.ref} --hours <n> keeps it longer)`;
    return `the base ${d.ref} is not a local branch any more`;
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
