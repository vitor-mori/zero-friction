#!/usr/bin/env node
// Turns on auto-update for the zero-friction marketplace in the project's .claude/settings.json,
// and declares the context-mode marketplace and turns it on, so a teammate who clones the project is offered the
// companion plugin (installed by setup, not a dependency: addons.mjs).
// Third-party marketplaces do not auto-update by default, and a plugin cannot turn it on from its own manifest.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot } from '../lib/config.mjs';

export const CONTEXT_MODE = { source: { source: 'github', repo: 'mksglu/context-mode' } };

export function enableAutoUpdate(settings, { marketplace = 'zero-friction', source } = {}) {
  const s = structuredClone(settings || {});
  s.extraKnownMarketplaces ||= {};
  const entry = s.extraKnownMarketplaces[marketplace] || {};
  if (source) entry.source = source;
  if (!entry.source) throw new Error(`No source for marketplace "${marketplace}": pass --repo owner/name or --path <dir>.`);
  entry.autoUpdate = true;
  s.extraKnownMarketplaces[marketplace] = entry;
  s.extraKnownMarketplaces['context-mode'] ||= structuredClone(CONTEXT_MODE);
  s.enabledPlugins ||= {};
  s.enabledPlugins[`zero-friction@${marketplace}`] ??= true;
  s.enabledPlugins['context-mode@context-mode'] ??= true;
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
  try {
    const next = enableAutoUpdate(settings, { marketplace: flags.marketplace || 'zero-friction', source });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
    console.log(flags.json ? JSON.stringify({ file, autoUpdate: true }) : `Auto-update on for ${flags.marketplace || 'zero-friction'} in .claude/settings.json.`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
