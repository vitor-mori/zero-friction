// A session keeps the hooks of the plugin version it loaded at its start: after an update mid-session it ran the old
// hooks, and the fixes of the new version did not apply. Once per session and installed version, the gate names the
// version loaded (this script's plugin folder) and the newest one installed for this repository (Claude Code's
// installed_plugins.json: the project or local records of the main checkout and its worktrees, else the user
// install). A session in a worktree loads the main checkout's record (Claude Code 2.1.358, tested 2026-12-30), so when
// the newest version sits only in another record a restart does not reach it: the line then names plugin-sync.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { bumpCounter, agentOf } from '../../../scripts/lib/hookio.mjs';
import { PLUGIN_ROOT } from '../../../scripts/lib/config.mjs';
import { readInstalled, samePath, compareVersions } from '../../../scripts/lib/plugin-scope.mjs';
import { mainCheckoutRoot, linkedWorktrees } from '../../../scripts/lib/worktree-paths.mjs';

export { compareVersions };

export function loadedVersion(pluginRoot = PLUGIN_ROOT) {
  try { return JSON.parse(fs.readFileSync(path.join(pluginRoot, '.claude-plugin', 'plugin.json'), 'utf8')).version || ''; } catch { return ''; }
}

function recordsOf(installed, name) {
  const out = [];
  for (const [id, entry] of Object.entries(installed?.plugins || {})) {
    if (id.split('@')[0] !== name) continue;
    for (const r of Array.isArray(entry) ? entry : [entry]) if (r?.version) out.push(r);
  }
  return out;
}

const newest = (recs) => recs.reduce((best, r) => (!best || compareVersions(r.version, best) > 0 ? r.version : best), '');

// The version of the plugin `name` installed for `roots`, or '': the newest project or local install of one of the
// roots, else the newest user install (it counts everywhere, but a project's own install wins over it).
// With `user: false`, '' instead of the user install.
export function installedVersion(installed, roots, { name = 'zero-friction', platform = process.platform, user = true } = {}) {
  const recs = recordsOf(installed, name);
  const project = newest(recs.filter((r) => r.scope !== 'user' && r.projectPath && roots.some((root) => samePath(r.projectPath, root, platform))));
  return project || (user ? newest(recs.filter((r) => r.scope === 'user')) : '');
}

// The line for the report, once per session and installed version; '' when the loaded version is the newest. Reads
// one JSON file; git lists the worktrees only when some record of the plugin is newer than the loaded version.
// Only under Claude Code: installed_plugins.json is its own, and Codex or Gemini load the plugin their own way.
export function versionLine({ input = {}, root }, { installed = readInstalled(), loaded = loadedVersion(), worktrees = linkedWorktrees, platform = process.platform } = {}) {
  if (!loaded || (input.client || agentOf(input)) !== 'claude') return '';
  const recs = recordsOf(installed, 'zero-friction');
  if (!recs.some((r) => compareVersions(r.version, loaded) > 0)) return '';
  let main = root;
  try { main = mainCheckoutRoot(root) || root; } catch {}
  let wts = [];
  try { wts = worktrees(main); } catch {}
  const repo = [...new Set([root, main, ...wts])];
  const top = installedVersion(installed, repo, { platform });
  if (!top || compareVersions(top, loaded) <= 0) return '';
  if (bumpCounter('plugin-version', `${input.session_id || 'nosession'}-${top}`) > 1) return '';
  // What a restart loads: the main checkout's record, else this checkout's own, else the user install.
  const restart = installedVersion(installed, [main], { platform, user: false }) || installedVersion(installed, [root], { platform });
  if (compareVersions(restart, top) >= 0) return `zero-friction ${loaded} loaded, ${top} installed: restart the session to use it (the hooks stay on the version loaded at the session's start).`;
  return `zero-friction ${loaded} loaded, ${top} installed for another checkout of this repository, but a restart here loads ${restart || 'nothing newer'}: run \`node "${path.join(PLUGIN_ROOT, 'scripts', 'setup', 'plugin-sync.mjs')}" --apply\` (brings every checkout's record to ${top}), then restart the session.`;
}
