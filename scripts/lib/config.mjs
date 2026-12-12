// Finds the project root and loads .zero-friction/config.json merged over the template defaults.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// Resolved from this file, not from CLAUDE_PLUGIN_ROOT: a Bash call can inherit that variable from another plugin.
export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function gitRoot(cwd) {
  try {
    // git prints C:/x on Windows; resolve it so it compares equal to path.join results.
    return path.resolve(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
  } catch { return null; }
}

export function findProjectRoot(start = process.cwd()) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.zero-friction', 'config.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return gitRoot(start) || path.resolve(start);
}

function isObject(v) { return v && typeof v === 'object' && !Array.isArray(v); }

export function deepMerge(base, over) {
  if (!isObject(base) || !isObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObject(v) && isObject(base[k]) ? deepMerge(base[k], v) : v;
  return out;
}

export function defaultConfig() {
  return JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'config.json'), 'utf8'));
}

// Returns { root, configured, config }. `configured` is false when the project has no config file.
export function loadConfig(start = process.cwd()) {
  const root = findProjectRoot(start);
  const file = path.join(root, '.zero-friction', 'config.json');
  const defaults = defaultConfig();
  if (!fs.existsSync(file)) {
    // Without a config the commands are unknown: never run the template's example commands.
    defaults.commands = { formatFile: {}, lintFile: {}, affectedChecks: [], affectedTests: '', fullCheck: '' };
    return { root, configured: false, config: defaults };
  }
  let own;
  try { own = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { throw new Error(`Invalid JSON in ${file}: ${e.message}`); }
  const config = deepMerge(defaults, own);
  // Command maps are replaced, not merged, so a project can drop a template command.
  if (own.commands) for (const k of Object.keys(own.commands)) config.commands[k] = own.commands[k];
  return { root, configured: true, config };
}

export function deliveriesDir(root, config) {
  return path.join(root, config.paths?.deliveries || '.zero-friction/deliveries');
}
