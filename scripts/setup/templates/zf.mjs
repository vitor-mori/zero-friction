#!/usr/bin/env node
// zero-friction for any agent (Codex, Gemini CLI, Cursor, a terminal): finds the installed plugin and runs one of
// its scripts, so AGENTS.md can name commands that work outside Claude Code. Written by the plugin's setup; safe to
// commit (it holds no path of this machine).
//
//   node .zero-friction/bin/zf.mjs wt create DEV-1234    worktree in worktree.dir, with ports and install
//   node .zero-friction/bin/zf.mjs <folder>/<script>.mjs  any script under the plugin's scripts/
//
// The plugin is found in this order: ZF_PLUGIN_ROOT; CLAUDE_PLUGIN_ROOT when it is zero-friction (Codex sets it
// for plugins too); Claude Code's install record (~/.claude/plugins/installed_plugins.json), preferring the
// install for this repository, then the user-wide one, then the newest; then Codex's copy of the plugin.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ALIASES = { wt: 'worktree/wt.mjs', ports: 'delivery/ports.mjs', status: 'delivery/status.mjs', config: 'config/config.mjs', base: 'delivery/worktree-base.mjs', agents: 'setup/other-agents.mjs', gemini: 'setup/gemini-extension.mjs', plugin: 'setup/plugin-sync.mjs' };

function isPlugin(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8')).name === 'zero-friction'; } catch { return false; }
}

function mainCheckout(cwd) {
  const r = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8' });
  const common = r.status === 0 ? r.stdout.trim() : '';
  return common ? path.resolve(path.basename(common) === '.git' ? path.dirname(common) : common) : path.resolve(cwd);
}

const same = (a, b) => {
  const n = (p) => path.resolve(String(p)).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' || process.platform === 'darwin' ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};

// Newest version folder first, compared as numbers (0.53.0 after 0.9.0); a name that is no version goes last.
const byVersionDesc = (a, b) => {
  const num = (v) => (/^\d+(\.\d+)*$/.test(v) ? v.split('.').map(Number) : null);
  const x = num(a); const y = num(b);
  if (!x || !y) return x ? -1 : y ? 1 : b.localeCompare(a);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0);
  return 0;
};

// The plugin folders to try, best first.
export function candidates(env = process.env, cwd = process.cwd()) {
  const out = [];
  for (const v of [env.ZF_PLUGIN_ROOT, env.CLAUDE_PLUGIN_ROOT]) if (v && isPlugin(v)) out.push(path.resolve(v));
  const home = env.CLAUDE_CODE_PLUGIN_CACHE_DIR || path.join(os.homedir(), '.claude', 'plugins');
  let installed = {};
  try { installed = JSON.parse(fs.readFileSync(path.join(home, 'installed_plugins.json'), 'utf8')).plugins || {}; } catch {}
  const main = mainCheckout(cwd);
  const recs = Object.entries(installed).filter(([id]) => id.startsWith('zero-friction@'))
    .flatMap(([, e]) => (Array.isArray(e) ? e : [e])).filter((r) => r && r.installPath && isPlugin(r.installPath));
  const rank = (r) => (r.projectPath && same(r.projectPath, main) ? 0 : r.scope === 'user' ? 1 : 2);
  recs.sort((a, b) => rank(a) - rank(b) || String(b.lastUpdated || '').localeCompare(String(a.lastUpdated || '')));
  // Codex keeps its copy in $CODEX_HOME/plugins/cache/<marketplace>/zero-friction/<version>: for a machine with Codex only.
  const codex = [];
  try {
    const cache = path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'plugins', 'cache');
    for (const m of fs.readdirSync(cache)) {
      const dir = path.join(cache, m, 'zero-friction');
      if (fs.existsSync(dir)) for (const v of fs.readdirSync(dir).sort(byVersionDesc)) if (isPlugin(path.join(dir, v))) codex.push(path.join(dir, v));
    }
  } catch {}
  return [...new Set([...out, ...recs.map((r) => path.resolve(r.installPath)), ...codex])];
}

// Run as a command (the shim), not when imported.
if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) main();

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd) { console.error(`Usage: zf.mjs <${Object.keys(ALIASES).join('|')}|folder/script.mjs> [args]`); process.exit(2); }
  const roots = candidates();
  if (!roots.length) { console.error('zero-friction is not installed on this machine (install it in Claude Code or Codex, or set ZF_PLUGIN_ROOT to a clone).'); process.exit(3); }
  const rel = ALIASES[cmd] || cmd;
  const inside = (root) => { const s = path.resolve(root, 'scripts', rel); return s.startsWith(path.join(root, 'scripts') + path.sep) ? s : null; };
  if (!inside(roots[0])) { console.error(`${rel} is not a script path.`); process.exit(2); }
  // An older install may lack a newer script: take the first install that has it.
  const root = roots.find((r) => fs.existsSync(inside(r)));
  if (!root) { console.error(`No script ${rel} in ${roots[0]}/scripts: update the plugin (claude plugin update zero-friction@zero-friction) or check the name.`); process.exit(2); }
  const script = inside(root);
  const r = spawnSync(process.execPath, [script, ...rest], { stdio: 'inherit', env: { ...process.env, ZF_PLUGIN_ROOT: root } });
  process.exit(r.status ?? 1);
}
