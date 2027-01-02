#!/usr/bin/env node
// Runs one of zero-friction's hooks for Gemini CLI. Written into the Gemini extension by
// scripts/setup/gemini-extension.mjs; the extension's hooks/hooks.json calls it with the hook's name.
// The plugin is the folder in plugin-root.json next to this file; when that folder is gone (the plugin was
// updated to a new folder), it is looked up again: ZF_PLUGIN_ROOT, then Claude Code's and Codex's install records.
// At session start, a plugin version other than the extension's refreshes the extension (its skills are copies).
// With no plugin found it does nothing, so Gemini CLI keeps working.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const version = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8')).version; } catch { return null; } };
const isPlugin = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8')).name === 'zero-friction'; } catch { return false; } };

// Newest version folder first, compared as numbers (0.53.0 after 0.9.0); a name that is no version goes last.
const byVersionDesc = (a, b) => {
  const num = (v) => (/^\d+(\.\d+)*$/.test(v) ? v.split('.').map(Number) : null);
  const x = num(a); const y = num(b);
  if (!x || !y) return x ? -1 : y ? 1 : b.localeCompare(a);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0);
  return 0;
};

function findRoot(env = process.env) {
  const out = [];
  try { out.push(JSON.parse(fs.readFileSync(path.join(here, 'plugin-root.json'), 'utf8')).root); } catch {}
  if (env.ZF_PLUGIN_ROOT) out.unshift(env.ZF_PLUGIN_ROOT);
  try {
    const home = env.CLAUDE_CODE_PLUGIN_CACHE_DIR || path.join(os.homedir(), '.claude', 'plugins');
    const recs = Object.entries(JSON.parse(fs.readFileSync(path.join(home, 'installed_plugins.json'), 'utf8')).plugins || {})
      .filter(([id]) => id.startsWith('zero-friction@')).flatMap(([, e]) => (Array.isArray(e) ? e : [e]))
      .sort((a, b) => String(b?.lastUpdated || '').localeCompare(String(a?.lastUpdated || '')));
    for (const r of recs) if (r?.installPath) out.push(r.installPath);
  } catch {}
  try {
    const cache = path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'plugins', 'cache');
    for (const m of fs.readdirSync(cache)) {
      const dir = path.join(cache, m, 'zero-friction');
      if (fs.existsSync(dir)) for (const v of fs.readdirSync(dir).sort(byVersionDesc)) out.push(path.join(dir, v));
    }
  } catch {}
  return out.find((d) => d && isPlugin(d)) || null;
}

const name = process.argv[2];
const root = findRoot();
if (!root || !/^[a-z-]+$/.test(name || '') || !fs.existsSync(path.join(root, 'hooks', `${name}.mjs`))) process.exit(0);
const input = fs.readFileSync(0);
if (name === 'session-start') {
  let mine = null;
  try { mine = JSON.parse(fs.readFileSync(path.join(here, 'gemini-extension.json'), 'utf8')).version; } catch {}
  if (mine !== version(root)) {
    try { const m = await import(pathToFileURL(path.join(root, 'scripts', 'setup', 'gemini-extension.mjs')).href); m.buildExtension(here, root); } catch {}
  }
}
const r = spawnSync(process.execPath, [path.join(root, 'hooks', `${name}.mjs`)], { input, stdio: ['pipe', 'inherit', 'inherit'], env: { ...process.env, ZF_AGENT: 'gemini', CLAUDE_PLUGIN_ROOT: root } });
process.exit(r.status ?? 0);
