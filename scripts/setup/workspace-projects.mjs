#!/usr/bin/env node
// Lists the projects of a repository in the shape of config.projects, from what the repo already declares:
// Nx (nx show projects, through the workspace's own Nx), package.json or pnpm workspaces, Gradle settings includes,
// Maven modules, Cargo workspace members and go.work modules.
// Same --write merge as nx-projects.mjs: new projects added, existing ones keep their own fields.
// Usage: workspace-projects.mjs [--from auto|nx|workspaces|gradle|maven|cargo|go] [--write] [--json] [--nx "<cmd>"]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot } from '../lib/config.mjs';
import { readNxProjects, mergeProjects, nxCommand, nxLocal, NX_MISSING } from './nx-projects.mjs';
import { readJsonOr as readJson } from '../lib/files.mjs';

const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const kind = (rel) => (/^(apps?|services?|e2e)\//.test(rel) ? 'app' : /^(libs?|packages?|modules?|shared|common)\//.test(rel) ? 'library' : 'app');

// Expands workspace patterns of the forms dir, dir/* and dir/** (folders that hold a package.json).
export function expandPatterns(root, patterns) {
  const out = new Set();
  for (const raw of patterns) {
    const pat = raw.replace(/^\.\//, '').replace(/\/$/, '');
    if (pat.startsWith('!')) continue;
    const m = /^(.*?)\/(\*\*?)$/.exec(pat);
    if (!m) { if (fs.existsSync(path.join(root, pat, 'package.json'))) out.add(pat); continue; }
    const walk = (rel, depth) => {
      let entries; try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (!e.isDirectory() || e.name === 'node_modules' || e.name.startsWith('.')) continue;
        const child = `${rel}/${e.name}`;
        if (fs.existsSync(path.join(root, child, 'package.json'))) out.add(child);
        if (m[2] === '**' && depth < 3) walk(child, depth + 1);
      }
    };
    walk(m[1], 0);
  }
  return [...out].sort();
}

export function readWorkspaces(root) {
  const pkg = readJson(path.join(root, 'package.json'));
  let patterns = Array.isArray(pkg?.workspaces) ? pkg.workspaces : pkg?.workspaces?.packages || [];
  const pnpm = readText(path.join(root, 'pnpm-workspace.yaml'));
  if (pnpm) patterns = [...patterns, ...[...(/packages:\s*\n((?:\s*-.*\n?)+)/.exec(pnpm)?.[1] || '').matchAll(/-\s*['"]?([^'"\n]+)['"]?/g)].map((m) => m[1].trim())];
  return expandPatterns(root, patterns).map((rel) => ({ name: readJson(path.join(root, rel, 'package.json'))?.name || rel.split('/').pop(), path: rel, type: kind(rel) }));
}

export function readGradle(root) {
  const text = readText(path.join(root, 'settings.gradle.kts')) || readText(path.join(root, 'settings.gradle'));
  const names = [...text.matchAll(/include\s*\(?([^)\n]+)\)?/g)].flatMap((m) => [...m[1].matchAll(/["']:?([\w:.-]+)["']/g)].map((x) => x[1]));
  return [...new Set(names)].map((n) => { const rel = n.replace(/:/g, '/'); return { name: n.split(':').pop(), path: rel, type: kind(rel) }; });
}

export function readMaven(root) {
  return [...readText(path.join(root, 'pom.xml')).matchAll(/<module>([^<]+)<\/module>/g)].map((m) => ({ name: m[1].split('/').pop(), path: m[1].trim(), type: kind(m[1].trim()) }));
}

// Cargo.toml [workspace] members (dir, dir/*); each member's own [package] name when it has one.
export function readCargo(root) {
  const text = readText(path.join(root, 'Cargo.toml'));
  const ws = /^\[workspace\]([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text)?.[1] || '';
  const members = /members\s*=\s*\[([\s\S]*?)\]/.exec(ws)?.[1] || '';
  const excluded = new Set([...(/exclude\s*=\s*\[([\s\S]*?)\]/.exec(ws)?.[1] || '').matchAll(/["']([^"']+)["']/g)].map((m) => m[1].replace(/\/$/, '')));
  const dirs = new Set();
  for (const m of members.matchAll(/["']([^"']+)["']/g)) {
    const pat = m[1].replace(/^\.\//, '').replace(/\/$/, '');
    if (!pat.endsWith('/*')) { if (fs.existsSync(path.join(root, pat, 'Cargo.toml'))) dirs.add(pat); continue; }
    const parent = pat.slice(0, -2);
    try { for (const e of fs.readdirSync(path.join(root, parent), { withFileTypes: true })) if (e.isDirectory() && fs.existsSync(path.join(root, parent, e.name, 'Cargo.toml'))) dirs.add(`${parent}/${e.name}`); } catch {}
  }
  return [...dirs].filter((d) => !excluded.has(d)).sort().map((rel) => {
    const own = readText(path.join(root, rel, 'Cargo.toml'));
    const name = /^\[package\][\s\S]*?^name\s*=\s*["']([^"']+)["']/m.exec(own)?.[1] || rel.split('/').pop();
    const lib = fs.existsSync(path.join(root, rel, 'src', 'lib.rs')) && !fs.existsSync(path.join(root, rel, 'src', 'main.rs'));
    return { name, path: rel, type: lib ? 'library' : kind(rel) };
  });
}

// go.work `use` directives (one line or a block); each module's name from its go.mod.
export function readGoWork(root) {
  const text = readText(path.join(root, 'go.work'));
  const uses = [...text.matchAll(/^use\s*\(([\s\S]*?)\)/gm)].flatMap((m) => m[1].split('\n')).concat([...text.matchAll(/^use\s+([^\s(]+)/gm)].map((m) => m[1]));
  const norm = (u) => { const t = u.replace(/\/\/.*$/, '').trim().replace(/\/+$/, ''); return t === '.' || t === '' ? t || null : t.replace(/^\.\//, ''); };
  const dirs = [...new Set(uses.map(norm).filter(Boolean))];
  return dirs.filter((d) => fs.existsSync(path.join(root, d, 'go.mod'))).map((rel) => {
    const mod = /^module\s+(\S+)/m.exec(readText(path.join(root, rel, 'go.mod')))?.[1] || rel;
    return { name: mod.split('/').pop(), path: rel, type: kind(rel) };
  });
}

export function detect(root, from = 'auto', nx = nxCommand(root)) {
  if (from === 'nx' || (from === 'auto' && fs.existsSync(path.join(root, 'nx.json')))) return { from: 'nx', projects: readNxProjects(root, nx) };
  const tries = { workspaces: readWorkspaces, gradle: readGradle, maven: readMaven, cargo: readCargo, go: readGoWork };
  for (const [name, fn] of Object.entries(tries)) {
    if (from !== 'auto' && from !== name) continue;
    const projects = fn(root);
    if (projects.length) return { from: name, projects };
  }
  return { from: 'none', projects: [] };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['write', 'json']);
  const root = path.resolve(flags.root || findProjectRoot());
  let r;
  try { r = detect(root, typeof flags.from === 'string' ? flags.from : 'auto', typeof flags.nx === 'string' ? flags.nx : nxCommand(root)); }
  catch (e) { console.error(typeof flags.nx !== 'string' && fs.existsSync(path.join(root, 'nx.json')) && !nxLocal(root) ? NX_MISSING : `Could not read the projects: ${(e.stderr || e.message || '').toString().trim().split('\n').slice(-3).join(' ')}`); process.exit(1); }
  if (!r.projects.length) { console.error('No workspace found (Nx, package.json/pnpm workspaces, Gradle includes, Maven modules, Cargo workspace, go.work); the repo is one project.'); process.exit(flags.write ? 1 : 0); }
  if (!flags.write) { console.log(JSON.stringify(flags.json ? r : r.projects, null, 2)); process.exit(0); }
  const file = path.join(root, '.zero-friction', 'config.json');
  if (!fs.existsSync(file)) { console.error('No .zero-friction/config.json; print without --write and put the list in the config setup generates.'); process.exit(1); }
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  const m = mergeProjects(cfg.projects || [], r.projects);
  cfg.projects = m.projects;
  delete cfg.projectType;
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
  if (flags.json) console.log(JSON.stringify({ from: r.from, ...m }, null, 2));
  else console.log(`${r.projects.length} project(s) from ${r.from} in config.projects; added: ${m.added.join(', ') || 'none'}; no longer found (kept, decide): ${m.removed.join(', ') || 'none'}`);
}
