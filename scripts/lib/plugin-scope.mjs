// Plugins installed with project or local scope are recorded by Claude Code per folder, by the exact path the
// install ran in (~/.claude/plugins/installed_plugins.json, projectPath). A worktree is another folder, so a plugin
// that the main checkout has installed this way is "enabled but not installed" there until it is installed again
// from inside the worktree. These helpers find those installs and repeat them for a new worktree.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export function pluginsRoot(env = process.env) {
  return env.CLAUDE_CODE_PLUGIN_CACHE_DIR || path.join(os.homedir(), '.claude', 'plugins');
}

export function readInstalled(root = pluginsRoot()) {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'installed_plugins.json'), 'utf8')); } catch { return null; }
}

// The folder as it is spelled on disk (letter case included on Windows and macOS), so the install record, the
// worktree path the hook prints and the session that opens it all use one spelling.
export function canonicalPath(p) {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
}

function norm(p, platform) {
  const s = path.resolve(String(p)).replace(/\\/g, '/').replace(/\/+$/, '');
  return platform === 'win32' || platform === 'darwin' ? s.toLowerCase() : s;
}

// Same folder, ignoring separators and, where the file system does, letter case.
export function samePath(a, b, platform = process.platform) {
  return !!a && !!b && norm(a, platform) === norm(b, platform);
}

function records(entry) { return Array.isArray(entry) ? entry : entry && typeof entry === 'object' ? [entry] : []; }

// [{ id, scope }] for each plugin installed with project or local scope for `root`, and not yet recorded with the
// exact spelling `wt` (the record has to match the folder the session opens).
export function installsToRepeat(installed, root, wt, platform = process.platform) {
  const out = [];
  for (const [id, entry] of Object.entries(installed?.plugins || {})) {
    const recs = records(entry);
    for (const scope of ['project', 'local']) {
      if (!recs.some((r) => r.scope === scope && samePath(r.projectPath, root, platform))) continue;
      if (recs.some((r) => r.scope === scope && r.projectPath === wt)) continue;
      out.push({ id, scope });
    }
  }
  return out;
}

function claudeInstall(id, scope, cwd) {
  const r = spawnSync('claude', ['plugin', 'install', id, '--scope', scope], { cwd, encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  return { ok: r.status === 0, output: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}` };
}

// Installs, from inside `wt`, each plugin that `root` has with project or local scope. The committed
// .claude/settings.json already enables them, so it is put back byte for byte if the install rewrote it.
// Returns [{ id, scope, ok, output }]; a failure leaves the worktree usable and says how to finish by hand.
export function repeatInstalls(root, wt, { installed = readInstalled(), run = claudeInstall, log = (s) => process.stderr.write(s) } = {}) {
  const todo = installsToRepeat(installed, root, wt);
  if (!todo.length) return [];
  const settings = path.join(wt, '.claude', 'settings.json');
  const before = fs.existsSync(settings) ? fs.readFileSync(settings) : null;
  const done = todo.map(({ id, scope }) => ({ id, scope, ...run(id, scope, wt) }));
  if (before && !before.equals(fs.existsSync(settings) ? fs.readFileSync(settings) : Buffer.alloc(0))) fs.writeFileSync(settings, before);
  for (const d of done) {
    if (d.ok) log(`zero-friction: installed ${d.id} (${d.scope} scope) for ${wt}.\n`);
    else log(`zero-friction: could not install ${d.id} for ${wt}; in that folder run: claude plugin install ${d.id} --scope ${d.scope}\n`);
  }
  return done;
}
