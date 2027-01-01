#!/usr/bin/env node
// Lists the projects of an Nx workspace in the shape of config.projects: { name, path, type, tags }.
// With --write, merges them into .zero-friction/config.json: new projects are added, existing ones keep
// their own fields (stackSkills, commands, sizing) and get their path and type refreshed; projects Nx no
// longer has are listed as removed but kept, so a person decides.
// Usage: nx-projects.mjs [--write] [--json] [--nx "<command that runs nx>"]
//   Default: the workspace's own node_modules/.bin/nx, else `npx --no-install nx`; never a download of Nx, whose
//   version could differ from the workspace's. With neither, it says to install the dependencies first.
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot } from '../lib/config.mjs';
import { withoutCredentials } from '../lib/plugin-options.mjs';
import { withWslDistro } from '../lib/platform.mjs';

const run = (cmd, cwd) => execSync(cmd, { cwd, env: withWslDistro(withoutCredentials(process.env)), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });

// The command that runs the workspace's own Nx.
export function nxCommand(root) {
  for (const name of process.platform === 'win32' ? ['nx.cmd', 'nx'] : ['nx']) {
    const bin = path.join(root, 'node_modules', '.bin', name);
    if (fs.existsSync(bin)) return JSON.stringify(bin);
  }
  return 'npx --no-install nx';
}
export const NX_MISSING = 'Nx is not installed in this workspace\'s node_modules: install the dependencies first (the lockfile\'s install, such as pnpm install), then run this again.';
export const nxLocal = (root) => nxCommand(root) !== 'npx --no-install nx';

export function readNxProjects(root, nx = nxCommand(root)) {
  const names = JSON.parse(run(`${nx} show projects --json`, root));
  return names.sort().map((name) => {
    const p = JSON.parse(run(`${nx} show project ${JSON.stringify(name)} --json`, root));
    const tags = Array.isArray(p.tags) && p.tags.length ? { tags: [...p.tags].sort() } : {};
    return { name, path: (p.root || '.').replace(/\\/g, '/') || '.', type: p.projectType === 'library' ? 'library' : 'app', ...tags };
  });
}

export function mergeProjects(current = [], found = []) {
  const byName = new Map(current.map((p) => [p.name, p]));
  const merged = found.map((f) => ({ ...(byName.get(f.name) || {}), ...f }));
  const removed = current.filter((p) => !found.some((f) => f.name === p.name) && !(p.name === 'root' && p.path === '.'));
  return { projects: [...merged, ...removed], added: found.filter((f) => !byName.has(f.name)).map((f) => f.name), removed: removed.map((p) => p.name) };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['write', 'json']);
  const root = path.resolve(flags.root || findProjectRoot());
  let found;
  try { found = readNxProjects(root, typeof flags.nx === 'string' ? flags.nx : nxCommand(root)); }
  catch (e) { console.error(typeof flags.nx !== 'string' && !nxLocal(root) ? NX_MISSING : `Could not read the Nx projects: ${(e.stderr || e.message || '').toString().trim().split('\n').slice(-3).join(' ')}`); process.exit(1); }
  if (!flags.write) { console.log(JSON.stringify(found, null, 2)); process.exit(0); }
  const file = path.join(root, '.zero-friction', 'config.json');
  if (!fs.existsSync(file)) { console.error('No .zero-friction/config.json; print without --write and put the list in the config setup generates.'); process.exit(1); }
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  const r = mergeProjects(cfg.projects || [], found);
  cfg.projects = r.projects;
  delete cfg.projectType;
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else console.log(`${found.length} Nx project(s) in config.projects; added: ${r.added.join(', ') || 'none'}; no longer in Nx (kept, decide): ${r.removed.join(', ') || 'none'}`);
}
