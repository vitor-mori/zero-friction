// Nx in the full check. After a pass, a small change in one library ran all nine items of a design-system monorepo's full check
// again (13 to 16 minutes): an item that runs `nx run-many -t <targets>` over the whole workspace now runs
// `nx affected -t <targets>` from the tree that passed, so Nx runs only the projects the change reaches, and the item
// counts as passed for the new tree. Each item also keeps Nx's own summary (tasks run, read from cache), so the person
// can see whether the cache helps.
// Nx 24.2.1 (command-line-utils.js parseFiles, read 2026-12-30): `--base` alone takes base..HEAD plus the uncommitted
// and untracked files; `--base` with `--head` takes only base..head; either way the base becomes the merge base of
// the two, so a base off HEAD's history would widen the run to the whole branch.
import fs from 'node:fs';
import path from 'node:path';
import { tryGit } from '../../lib/run.mjs';
import { commitFor } from './tree.mjs';

// `[VAR=value ...] [runner] nx run-many <args>`, the runner being pnpm, yarn or bun (with exec), npx, npm exec, bunx or node with
// the path of Nx's bin. One command only: a chain (&&, ||, ;, |) or a subshell is left as it is.
const RUN_MANY = /^(\s*(?:\w+=\S*\s+)*(?:(?:pnpm|yarn|bun)\s+(?:exec\s+)?|npx\s+(?:--no-install\s+)?|npm\s+exec\s+(?:--\s+)?|bunx\s+|node\s+)?(?:[^\s]*[\\/])?nx(?:\.cmd|\.js|\.mjs)?\s+)run-many(?=\s|$)(.*)$/;
const TARGETS = /(?:^|\s)(?:-t|--targets?)(?:=|\s)\S/;
const SCOPED = /(?:^|\s)(?:-p|--projects?|--base|--head|--files|--uncommitted|--untracked|--affected)(?:=|\s|$)/;

// A run that skips the cache asks for every task to run anew, and an e2e target reads the built apps as a whole (Nx's
// project graph does not see what a browser suite reaches): both stay as they are.
const UNCACHED = /(?:^|\s)--skip-?[nN]x-?[cC]ache(?:=|\s|$)/;
const E2E = /(?:^|[\s,=])e2e[\w:-]*(?=[\s,]|$)/i;

// The `nx affected` form of a run, or null when the run is not a whole-workspace `nx run-many` with targets.
export function affectedRun(run, base, head = null) {
  const r = String(run || '');
  if (/&&|\|\||[;|`]|\$\(/.test(r)) return null;
  const m = r.match(RUN_MANY);
  if (!m || !TARGETS.test(m[2]) || SCOPED.test(m[2]) || UNCACHED.test(m[2]) || E2E.test(m[2])) return null;
  const args = m[2].replace(/(^|\s)--all(?=\s|$)/g, '$1').replace(/\s+$/, '');
  return `${m[1]}affected${args} --base=${base}${head ? ` --head=${head}` : ''}`;
}

// The paths in no Nx project folder: no folder between the file and the root (the root excluded) holds a project.json
// or a package.json. Nx reads a change there only through a named input, which a root file seldom is, so `nx affected`
// would run nothing for it.
export function outsideNxProjects(root, paths) {
  return paths.filter((rel) => {
    let dir = path.posix.dirname(String(rel).replace(/\\/g, '/'));
    while (dir && dir !== '.' && dir !== '/') {
      if (fs.existsSync(path.join(root, dir, 'project.json')) || fs.existsSync(path.join(root, dir, 'package.json'))) return false;
      dir = path.posix.dirname(dir);
    }
    return true;
  });
}

// On unless fullCheckAffected is false; only in a workspace with nx.json at the root.
export function affectedEnabled(root, config) {
  return config.fullCheckAffected !== false && fs.existsSync(path.join(root, 'nx.json'));
}

// The --base (and --head) that make `nx affected` see exactly what differs between the tree that passed and `toTree`:
// a commit of HEAD's last 50 whose tree is the one that passed (the commit made from staged changes that passed, or
// the pass's own commit) as --base alone, since Nx adds the uncommitted and untracked files; else two commit objects
// made for the two trees (an amend left the pass's commit off HEAD's history). Null when git cannot make them.
export function affectedRange(root, fromTree, toTree) {
  for (const line of (tryGit(['log', '-n', '50', '--format=%H %T', 'HEAD'], root) || '').split('\n')) {
    const [c, t] = line.split(' ');
    if (t && t === fromTree) return { base: c };
  }
  const base = commitFor(root, fromTree);
  const head = base && toTree ? commitFor(root, toTree, base) : null;
  return head ? { base, head } : null;
}

// Nx's own summary lines in a run's output (ANSI colours off): tasks run and read from cache, nothing to run, and
// how many tasks came from the local and from the remote cache.
const SUMMARY = /Nx read the output from the cache|Successfully ran|No tasks were run|No projects with .* were run|Ran targets? .* for|Failed tasks|Nx Cloud.*(?:cache|disabled|enabled)|remote cach/i;
export function nxSummary(output) {
  const lines = String(output || '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').split(/\r?\n/).map((l) => l.trim().replace(/^>?\s*NX\s+/, '').trim());
  const out = [...new Set(lines.filter((l) => l.length < 300 && SUMMARY.test(l) && !/\[(?:local|remote) cache\]/.test(l)))].slice(0, 4);
  const local = lines.filter((l) => /\[local cache\]/.test(l)).length;
  const remote = lines.filter((l) => /\[remote cache\]/.test(l)).length;
  if (local || remote) out.push(`tasks from cache: ${local} local, ${remote} remote`);
  return out;
}
