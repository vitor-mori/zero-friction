#!/usr/bin/env node
// Turns on auto-update for the zero-friction marketplace in the project's .claude/settings.json,
// and declares the companion plugins' marketplaces and turns them on (context-mode), so a teammate who clones the
// project is offered them (installed by setup, not a dependency: addons.mjs). A companion in addons.plugins.skip, or
// every companion when addons.plugins.enabled is false, is left out.
// That file is committed: the change reaches every teammate, so the briefing names it before the yes.
// Third-party marketplaces do not auto-update by default, and a plugin cannot turn it on from its own manifest.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot, loadConfig } from '../lib/config.mjs';
import { COMPANIONS } from './addons/companions.mjs';
import { addonsConfig } from './addons/settings.mjs';

export const CONTEXT_MODE = { source: { source: 'github', repo: 'mksglu/context-mode' } };

export function enableAutoUpdate(settings, { marketplace = 'zero-friction', source, skip = [] } = {}) {
  const s = structuredClone(settings || {});
  s.extraKnownMarketplaces ||= {};
  const entry = s.extraKnownMarketplaces[marketplace] || {};
  if (source) entry.source = source;
  if (!entry.source) throw new Error(`No source for marketplace "${marketplace}": pass --repo owner/name or --path <dir>.`);
  entry.autoUpdate = true;
  s.extraKnownMarketplaces[marketplace] = entry;
  s.enabledPlugins ||= {};
  s.enabledPlugins[`zero-friction@${marketplace}`] ??= true;
  for (const c of COMPANIONS) {
    if (skip.includes(c.id)) continue;
    s.extraKnownMarketplaces[c.marketplace] ||= { source: { source: 'github', repo: c.repo } };
    s.enabledPlugins[c.id] ??= true;
  }
  return s;
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2));
  const root = findProjectRoot(process.cwd());
  const file = path.join(root, '.claude', 'settings.json');
  let settings = {};
  if (fs.existsSync(file)) {
    try { settings = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error(`Invalid JSON in ${file}: ${e.message}`); process.exit(1); }
  }
  const source = flags.repo ? { source: 'github', repo: flags.repo } : flags.path ? { source: 'directory', path: flags.path } : undefined;
  let skip = [];
  try { const a = addonsConfig(loadConfig(root).config).plugins; skip = a.enabled === false ? COMPANIONS.map((c) => c.id) : a.skip; } catch {}
  try {
    const next = enableAutoUpdate(settings, { marketplace: flags.marketplace || 'zero-friction', source, skip });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
    console.log(flags.json ? JSON.stringify({ file, autoUpdate: true }) : `Auto-update on for ${flags.marketplace || 'zero-friction'} in .claude/settings.json.`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
