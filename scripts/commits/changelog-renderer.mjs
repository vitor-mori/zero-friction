#!/usr/bin/env node
// Puts the plugin's Nx Release changelog renderer in the project and, with --wire, points nx.json at it.
// The renderer turns each change line of a commit body ("- [improve] select keeps its value", the format
// in commits.changeLines) into a changelog entry under its type's title; commits without lines render as Nx
// renders them. The file is copied, not linked, so releases in CI do not need the plugin.
// Usage: changelog-renderer.mjs install [--path tools/release/changelog-renderer.cjs] [--wire] [--force] [--json]
//        changelog-renderer.mjs status [--json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';

export const TEMPLATE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates', 'changelog-renderer.cjs');
export const DEFAULT_PATH = 'tools/release/changelog-renderer.cjs';
const MARK = 'written by zero-friction';

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// Where nx.json points its changelogs' renderers, and whether the file there is this plugin's.
export function rendererStatus(root) {
  const nx = readJson(path.join(root, 'nx.json'));
  const cl = nx?.release?.changelog || {};
  const targets = [];
  for (const key of ['projectChangelogs', 'workspaceChangelog']) {
    const v = cl[key];
    if (!v) continue;
    const r = typeof v === 'object' && typeof v.renderer === 'string' ? v.renderer : '';
    const file = r ? path.resolve(root, r.replace('{workspaceRoot}/', '').replace('{workspaceRoot}', '.')) : '';
    const own = !!file && fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(MARK);
    targets.push({ changelog: key, renderer: r || 'nx default', own, exists: !r || (file && fs.existsSync(file)) });
  }
  return { nxRelease: !!nx?.release, targets };
}

export function install(root, { rel = DEFAULT_PATH, wire = false, force = false } = {}) {
  const dest = path.join(root, rel);
  const fresh = fs.readFileSync(TEMPLATE, 'utf8');
  const changes = [];
  if (fs.existsSync(dest) && !force && !fs.readFileSync(dest, 'utf8').includes(MARK)) throw new Error(`${rel} exists and is not the plugin's renderer; pass another --path or --force.`);
  if (!fs.existsSync(dest) || fs.readFileSync(dest, 'utf8') !== fresh) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, fresh);
    changes.push(`wrote ${rel}`);
  }
  const ref = `{workspaceRoot}/${rel.split(path.sep).join('/')}`;
  const nxFile = path.join(root, 'nx.json');
  const nx = readJson(nxFile);
  const snippet = { release: { changelog: { projectChangelogs: { renderer: ref } } } };
  if (wire) {
    if (!nx?.release) throw new Error('nx.json has no "release" section; set up Nx Release first, then wire the renderer.');
    const cl = (nx.release.changelog ||= {});
    let touched = false;
    for (const key of ['projectChangelogs', 'workspaceChangelog']) {
      const v = cl[key];
      if (v === undefined && key === 'workspaceChangelog' && cl.projectChangelogs) continue;
      if (v === false) continue;
      if (v === undefined || v === true) cl[key] = { renderer: ref };
      else if (v.renderer !== ref) { if (v.renderer && !force) throw new Error(`nx.json release.changelog.${key} already uses ${v.renderer}; pass --force to replace it.`); v.renderer = ref; }
      else continue;
      touched = true;
      changes.push(`nx.json release.changelog.${key}.renderer = ${ref}`);
    }
    if (touched) fs.writeFileSync(nxFile, JSON.stringify(nx, null, 2) + '\n');
  }
  return { path: rel, ref, changes, snippet };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['wire', 'force', 'json']);
  const { root, config } = loadConfig();
  if (_[0] === 'status') {
    const s = rendererStatus(root);
    if (flags.json) console.log(JSON.stringify(s, null, 2));
    else if (!s.nxRelease) console.log('nx.json has no release section');
    else for (const t of s.targets) console.log(`${t.changelog}: ${t.renderer}${t.own ? ' (zero-friction)' : ''}${t.exists ? '' : ' (file missing)'}`);
  } else if (_[0] === 'install') {
    const rel = typeof flags.path === 'string' ? flags.path : config.changelog?.renderer || DEFAULT_PATH;
    try {
      const r = install(root, { rel, wire: !!flags.wire, force: !!flags.force });
      if (flags.json) console.log(JSON.stringify(r, null, 2));
      else {
        for (const c of r.changes) console.log(c);
        if (!flags.wire) console.log(`Point nx.json at it:\n${JSON.stringify(r.snippet, null, 2)}`);
        else if (!r.changes.some((c) => c.startsWith('nx.json'))) console.log('nx.json already points at it');
      }
    } catch (e) { console.error(e.message); process.exit(1); }
  } else {
    console.error('Usage: changelog-renderer.mjs install [--path p] [--wire] [--force] [--json] | status [--json]');
    process.exit(2);
  }
}
