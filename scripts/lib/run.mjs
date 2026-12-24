import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

// Runs a shell command from the project config. Returns { ok, code, output }.
export function sh(command, cwd, timeoutMs = 120000) {
  const r = spawnSync(command, { cwd, shell: true, encoding: 'utf8', timeout: timeoutMs, env: process.env });
  const output = `${r.stdout || ''}${r.stderr || ''}`;
  return { ok: r.status === 0, code: r.status ?? 1, output: r.error ? `${output}\n${r.error.message}` : output };
}

// cmd.exe (Node's shell on Windows) does not understand single quotes.
// One argument only: it is used as files.map(shellQuote).
export function shellQuote(s) {
  if (process.platform === 'win32') return `"${String(s).replace(/"/g, '""')}"`;
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

// Relative path with forward slashes, for plans, indexes and output read on any OS.
export function relPosix(from, to) { return path.relative(from, to).split(path.sep).join('/'); }

export function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
export function tryGit(args, cwd) { try { return git(args, cwd); } catch { return null; } }

// Where the current work started: the merge-base with the base branch (or with origin/<base> when working on the
// base branch itself), so work already committed on a branch is still "changed". Null when there is no base.
export function workBase(cwd, base = 'main') {
  const branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
  const ref = branch && branch !== base ? base : `origin/${base}`;
  if (tryGit(['rev-parse', '--verify', '--quiet', ref], cwd) == null) return null;
  return tryGit(['merge-base', ref, 'HEAD'], cwd) || null;
}

// Files changed by the current work: committed since `start` (a commit, such as branch-start's ownBase) or else since
// workBase (when given a base), staged, unstaged and untracked.
export function changedFiles(cwd, base, start) {
  const from = start !== undefined ? start : base ? workBase(cwd, base) : null;
  const tracked = (from && tryGit(['diff', '--name-only', from], cwd)) ?? tryGit(['diff', '--name-only', 'HEAD'], cwd) ?? tryGit(['diff', '--name-only'], cwd) ?? '';
  const untracked = tryGit(['ls-files', '--others', '--exclude-standard'], cwd) ?? '';
  return [...new Set([...tracked.split('\n'), ...untracked.split('\n')].filter(Boolean))];
}
