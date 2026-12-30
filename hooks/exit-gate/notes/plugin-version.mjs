// A session keeps the hooks of the plugin version it loaded at its start: after an update mid-session it ran the old
// hooks, and the fixes of the new version did not apply. Once per session and installed version, the gate names the
// version loaded (this script's plugin folder) and the newest one installed for this project (Claude Code's
// installed_plugins.json: the user install, or the project or local one of this checkout or the main checkout), so the
// person can restart the session.
import fs from 'node:fs';
import path from 'node:path';
import { bumpCounter, agentOf } from '../../../scripts/lib/hookio.mjs';
import { PLUGIN_ROOT } from '../../../scripts/lib/config.mjs';
import { readInstalled, samePath } from '../../../scripts/lib/plugin-scope.mjs';
import { mainCheckoutRoot } from '../../../scripts/lib/worktree-paths.mjs';

const parts = (v) => String(v || '').replace(/^v/, '').split(/[.+-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
// -1, 0 or 1, by major, minor and patch.
export function compareVersions(a, b) {
  const x = parts(a); const y = parts(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

export function loadedVersion(pluginRoot = PLUGIN_ROOT) {
  try { return JSON.parse(fs.readFileSync(path.join(pluginRoot, '.claude-plugin', 'plugin.json'), 'utf8')).version || ''; } catch { return ''; }
}

// The version of the plugin `name` installed for `roots`, or '': the newest project or local install of one of the
// roots, which is what Claude Code loads there, else the newest user install (it counts everywhere, but a project's
// own install wins over it).
export function installedVersion(installed, roots, { name = 'zero-friction', platform = process.platform } = {}) {
  let project = '';
  let user = '';
  const newer = (v, best) => !best || compareVersions(v, best) > 0;
  for (const [id, entry] of Object.entries(installed?.plugins || {})) {
    if (id.split('@')[0] !== name) continue;
    for (const r of Array.isArray(entry) ? entry : [entry]) {
      if (!r?.version) continue;
      if (r.scope === 'user') { if (newer(r.version, user)) user = r.version; continue; }
      if (r.projectPath && roots.some((root) => samePath(r.projectPath, root, platform)) && newer(r.version, project)) project = r.version;
    }
  }
  return project || user;
}

// The line for the report, once per session and installed version; '' when the loaded version is the newest.
// Only under Claude Code: installed_plugins.json is its own, and Codex or Gemini load the plugin their own way.
export function versionLine({ input = {}, root }, { installed = readInstalled(), loaded = loadedVersion() } = {}) {
  if (!loaded || (input.client || agentOf(input)) !== 'claude') return '';
  let main = root;
  try { main = mainCheckoutRoot(root) || root; } catch {}
  const newest = installedVersion(installed, [...new Set([root, main])]);
  if (!newest || compareVersions(newest, loaded) <= 0) return '';
  if (bumpCounter('plugin-version', `${input.session_id || 'nosession'}-${newest}`) > 1) return '';
  return `zero-friction ${loaded} loaded, ${newest} installed: restart the session to use it (the hooks stay on the version loaded at the session's start).`;
}
