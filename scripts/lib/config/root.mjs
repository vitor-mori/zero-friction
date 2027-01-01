// Where the plugin and the project are: the plugin's own folder and the project root a script runs in.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// Resolved from this file, not from CLAUDE_PLUGIN_ROOT: a Bash call can inherit that variable from another plugin.
export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export function gitRoot(cwd) {
  try {
    // git prints C:/x on Windows; resolve it so it compares equal to path.join results.
    return path.resolve(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
  } catch { return null; }
}

// The nearest folder with .zero-friction/config.json, looking no higher than the repository's own top (the first
// folder with a .git entry, a linked worktree's .git file included): a config in a folder above the clone (a home
// folder, a parent of many clones) belongs to no project, and would set the hooks' commands for every repo under it.
export function findProjectRoot(start = process.cwd()) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.zero-friction', 'config.json'))) return dir;
    if (fs.existsSync(path.join(dir, '.git'))) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return gitRoot(start) || path.resolve(start);
}
