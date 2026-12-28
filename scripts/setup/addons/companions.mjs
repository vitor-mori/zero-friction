// Companion Claude Code plugins, installed by setup in zero-friction's own scope instead of declared as dependencies.
import os from 'node:os';
import path from 'node:path';
import { readInstalled, samePath } from '../../lib/plugin-scope.mjs';
import { readJsonOr as readJson } from '../../lib/files.mjs';
import { which, extraBinDirs } from './bins.mjs';

// Plugins that go well with zero-friction, installed by setup instead of declared as dependencies.
export const COMPANIONS = [
  { id: 'context-mode@context-mode', marketplace: 'context-mode', repo: 'mksglu/context-mode', why: 'keeps large tool output out of the context window' },
];

// Companion plugins: installed for this project (project or local scope here) or for the person (user scope).
// `enabled` is the plugins the user and project settings turn on.
export function checkCompanions(root, { env, claudeHome, enabled }) {
  const pluginsDir = env.CLAUDE_CODE_PLUGIN_CACHE_DIR || path.join(claudeHome, 'plugins');
  const installed = readInstalled(pluginsDir)?.plugins || {};
  const known = readJson(path.join(pluginsDir, 'known_marketplaces.json')) || {};
  const plugins = COMPANIONS.map((c) => {
    const recs = [].concat(installed[c.id] || []);
    const here = recs.some((r) => r.scope === 'user' || ((r.scope === 'project' || r.scope === 'local') && samePath(r.projectPath, root)));
    return { id: c.id, installed: here, enabled: enabled[c.id] !== false, marketplace: !!known[c.marketplace] };
  });
  // Companions go in the scope zero-friction itself has here (local when it was installed for this machine only).
  const own = [].concat(installed['zero-friction@zero-friction'] || []).find((r) => (r.scope === 'project' || r.scope === 'local') && samePath(r.projectPath, root));
  return { plugins, pluginScope: own?.scope || 'project' };
}

export function planCompanions(state, a, env) {
  const steps = [];
  for (const c of COMPANIONS) {
    if (a.plugins.skip.includes(c.id)) continue;
    const st = state.plugins.find((x) => x.id === c.id) || {};
    if (!st.installed && !which('claude', env, extraBinDirs(env.HOME || os.homedir(), env))) steps.push({ addon: 'plugins', kind: 'note', why: `${c.id} is not installed and the claude command is not on PATH: in Claude Code run /plugin marketplace add ${c.repo}, then /plugin install ${c.id}` });
    else if (!st.installed) {
      const scope = state.pluginScope || 'project';
      if (!st.marketplace) steps.push({ addon: 'plugins', kind: 'wire', run: `claude plugin marketplace add ${c.repo} --scope ${scope}`, why: `marketplace of ${c.id}` });
      steps.push({ addon: 'plugins', kind: 'install', run: `claude plugin install ${c.id} --scope ${scope}`, why: `${c.id} ${c.why}; a companion, not a dependency, so evals can turn it off` });
    } else if (!st.enabled) steps.push({ addon: 'plugins', kind: 'note', why: `${c.id} is installed but turned off in the settings; turn it on in /plugin, or add it to addons.plugins.skip` });
  }
  return steps;
}
