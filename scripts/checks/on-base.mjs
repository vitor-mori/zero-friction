#!/usr/bin/env node
// Runs one command on the branch's base, in a temporary worktree, to tell whether a failure is this branch's or was
// already there. One session said a failing lint was "already on master" because the line existed there, without
// running it there; the file had changed on the branch.
// The base is --base, else the commit the branch started from (its recorded start, or the merge-base with
// gitHost.baseBranch: ownBase), not the base branch's current tip, which may hold newer work, else gitHost.baseBranch.
// The current checkout's node_modules is linked in, so the command runs without a new install.
// Usage: on-base.mjs "<command>" [--base <ref>] [--json]
// Exit: 0 passes on the base (the branch caused the failure), 1 fails there too, 2 usage or no base.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { shCheck, tryGit } from '../lib/run.mjs';
import { tail } from '../lib/hookio.mjs';
import { readStart, ownBase } from '../lib/branch-start.mjs';

// { ref, label }: what to check out, and how to name it in the report.
export function baseRef(root, config, given) {
  if (given) return { ref: given, label: given };
  const start = ownBase(root, config);
  if (start) return { ref: start, label: `${readStart(root)?.ref || config.gitHost?.baseBranch || 'main'} where this branch started` };
  const fallback = config.gitHost?.baseBranch || 'main';
  return { ref: fallback, label: fallback };
}

export function runOnBase(root, config, command, { base } = {}) {
  const { ref, label } = baseRef(root, config, base);
  const commit = tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root);
  if (!commit) throw new Error(`No commit for the base "${label}"; pass --base <ref>.`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-on-base-'));
  const wt = path.join(dir, 'base');
  if (tryGit(['worktree', 'add', '--detach', '-q', wt, commit], root) === null) throw new Error(`Could not make a worktree at ${label}.`);
  const link = path.join(wt, 'node_modules');
  let linked = false;
  try {
    const nm = path.join(root, 'node_modules');
    if (fs.existsSync(nm) && !fs.existsSync(link)) { fs.symlinkSync(nm, link, process.platform === 'win32' ? 'junction' : 'dir'); linked = true; }
    const r = shCheck(command, wt, 1800e3);
    return { base: label, commit, ok: r.ok, code: r.code, output: tail(r.output, 3000) };
  } finally {
    // The link goes first, on its own: a removal that followed it (a Windows junction) would empty the checkout's own
    // node_modules.
    if (linked) unlinkLink(link);
    tryGit(['worktree', 'remove', '--force', wt], root);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Removes a symbolic link or junction itself, never what it points to.
export function unlinkLink(p) {
  try {
    if (!fs.lstatSync(p).isSymbolicLink() && process.platform !== 'win32') return false;
    try { fs.unlinkSync(p); } catch { fs.rmdirSync(p); }
    return true;
  } catch { return false; }
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  if (!_[0]) { console.error('Usage: on-base.mjs "<command>" [--base <ref>] [--json]'); process.exit(2); }
  const { root, config } = loadConfig();
  try {
    const r = runOnBase(root, config, _[0], { base: typeof flags.base === 'string' ? flags.base : undefined });
    if (flags.json) console.log(JSON.stringify(r, null, 2));
    else console.log(r.ok ? `Passes on ${r.base} (${r.commit.slice(0, 8)}): the failure comes from this branch.` : `Fails on ${r.base} (${r.commit.slice(0, 8)}) too:\n${r.output}`);
    process.exit(r.ok ? 0 : 1);
  } catch (e) { console.error(e.message); process.exit(2); }
}
