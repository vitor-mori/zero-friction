// The Nx project graph of a new worktree, computed once after the install. Nx caches the graph in the workspace
// (.nx/workspace-data), and lint rules that read it (@nx/enforce-module-boundaries) skip their check when no graph is
// cached yet, so a first lint in a fresh worktree passed boundaries it should have failed. `nx show projects` builds and
// caches the graph; it runs through the workspace's package manager, never a download of Nx, and a failure or a timeout
// only adds a note: the worktree works without it, and the first Nx command computes the graph anyway.
import fs from 'node:fs';
import path from 'node:path';
import { sh } from '../run.mjs';

// The command that runs the workspace's own Nx through its package manager, or '' when Nx is not installed there
// (no node_modules/.bin/nx: the install was skipped or failed, and pnpm exec or npx would then reach for a download).
export function nxExec(wt) {
  const has = (f) => fs.existsSync(path.join(wt, f));
  if (!has('nx.json')) return '';
  const bin = ['nx', 'nx.cmd'].map((b) => path.join('node_modules', '.bin', b)).find(has);
  if (!bin) return '';
  if (has('pnpm-lock.yaml')) return 'pnpm exec nx';
  if (has('yarn.lock')) return 'yarn nx';
  if (has('package-lock.json')) return 'npx --no-install nx';
  return JSON.stringify(path.join(wt, bin));
}

// Runs `nx show projects` in `wt` within `timeoutMs`. Returns { ran: false, reason } when there was nothing to run,
// { ran: true, ok, projects, note } otherwise; `note` is the one line for stderr when it did not work.
export function warmNxGraph(wt, { timeoutMs = 120000, run = sh } = {}) {
  const nx = nxExec(wt);
  if (!nx) return { ran: false, reason: fs.existsSync(path.join(wt, 'nx.json')) ? 'Nx is not installed in the worktree' : 'not an Nx workspace' };
  const r = run(`${nx} show projects`, wt, timeoutMs);
  if (r.ok) return { ran: true, ok: true, projects: r.output.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^\W/.test(l)).length, note: '' };
  const why = r.signal ? `stopped after ${Math.round(timeoutMs / 1000)}s` : (r.output.trim().split('\n').slice(-1)[0] || `exit ${r.code}`);
  return { ran: true, ok: false, projects: 0, note: `zero-friction: \`${nx} show projects\` did not finish in ${wt} (${why}); the Nx project graph is computed by the first Nx command there, and until then lint rules that read it (module boundaries) may skip.` };
}
