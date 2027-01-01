import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-data-'));
// Tests never read the person's own user config: every test process and the scripts it spawns use an empty folder.
export const USER_CONFIG_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-user-'));
process.env.ZF_CONFIG_HOME = USER_CONFIG_HOME;
process.env.ZF_TEST = '1';
process.env.ZF_TELEMETRY = 'off';

export function tmp(prefix = 'zf-') { return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix))); }

export function write(root, rel, content) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

export function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

// A git repo with one commit and an optional .zero-friction/config.json.
export function repo(config) {
  const root = tmp();
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  write(root, 'README.md', '# test\n');
  if (config) write(root, '.zero-friction/config.json', JSON.stringify(config, null, 2));
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'init');
  return root;
}

export function run(script, { args = [], input, cwd, env = {} } = {}) {
  const r = spawnSync(process.execPath, [path.join(PLUGIN, script.startsWith('hooks/') ? '' : 'scripts', script), ...args], {
    cwd, input: input === undefined ? '' : typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN, CLAUDE_PLUGIN_DATA: DATA, ...env },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
