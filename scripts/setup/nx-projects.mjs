#!/usr/bin/env node
// Lists the projects of an Nx workspace in the shape of config.projects: { name, path, type, tags }.
// With --write, merges them into .zero-friction/config.json: new projects are added, existing ones keep
// their own fields (stackSkills, commands, sizing) and get their path and type refreshed; projects Nx no
// longer has are listed as removed but kept, so a person decides.
// Usage: nx-projects.mjs [--write] [--json] [--nx "<command that runs nx>"]   (default: npx nx)
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot } from '../lib/config.mjs';

const run = (cmd, cwd) => execSync(cmd, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });

export function readNxProjects(root, nx = 'npx nx') {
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
  try { found = readNxProjects(root, typeof flags.nx === 'string' ? flags.nx : 'npx nx'); }
  catch (e) { console.error(`Could not read the Nx projects: ${(e.stderr || e.message || '').toString().trim().split('\n').slice(-3).join(' ')}`); process.exit(1); }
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
