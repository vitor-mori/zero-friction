// Loads the project's config over the template defaults and the user file.
import { execFileSync } from 'node:child_process';
import { findProjectRoot } from './root.mjs';
import { deepMerge, defaultConfig, DEFAULT_CONFIG_FILE, userLayer, userConfigFile, projectConfigFile, readJson } from './layers.mjs';
import { normalizeConfig } from './normalize.mjs';
import { legacyCommandDefaults } from '../../config/js-defaults.mjs';

// Returns { root, configured, config, layers }. `configured` is false when the project has no config file; the
// user's values still apply then. `layers` holds each layer's file and raw values, for `config.mjs get --origin`.
export function loadConfig(start = process.cwd(), { userFile } = {}) {
  const root = findProjectRoot(start);
  const file = projectConfigFile(root);
  return composeConfig(root, file, readJson(file, 'project config'), userFile);
}

// The project file as a git ref has it (`git show <ref>:.zero-friction/config.json`), over the defaults and the user
// file as usual. For a checkout that was never set up (master) whose worktrees start from a branch that was (ACME-100).
// Null when the ref has no such file. `fromRef` in the result names the ref.
export function loadConfigFromRef(root, ref, { userFile } = {}) {
  let text;
  try { text = execFileSync('git', ['show', `${ref}:.zero-friction/config.json`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch { return null; }
  let own;
  try { own = JSON.parse(text); } catch (e) { throw new Error(`Invalid JSON in project config ${ref}:.zero-friction/config.json: ${e.message}`); }
  return { ...composeConfig(root, `${ref}:.zero-friction/config.json`, own, userFile), fromRef: ref };
}

function composeConfig(root, file, own, userFile) {
  const defaults = defaultConfig();
  const user = userLayer(userFile || userConfigFile());
  const layers = [
    { name: 'default', file: DEFAULT_CONFIG_FILE, values: defaults },
    { name: 'user', file: user.file, exists: user.exists, values: user.values, dropped: user.dropped },
    { name: 'project', file, exists: !!own, values: own || {} },
  ];
  const base = deepMerge(defaults, user.values);
  if (!own) {
    // Without a config the commands are unknown: never run the template's example commands.
    base.commands = { formatFile: {}, lintFile: {}, affectedChecks: [], affectedTests: '', fullCheck: '' };
    return { root, configured: false, config: normalizeConfig(base), layers };
  }
  // An empty worktree.dir (the template's, copied at setup) means "the default", so it keeps the person's own folder
  // instead of hiding it; a project that wants Claude Code's folder for everyone writes .claude/worktrees. A
  // worktree.portShift of 0 (the template's) keeps the shift of the person's machine the same way.
  const inherit = (k, v) => (k === 'dir' && v === '') || (k === 'portShift' && v === 0);
  const ownMerged = own.worktree && Object.entries(own.worktree).some(([k, v]) => inherit(k, v)) ? { ...own, worktree: Object.fromEntries(Object.entries(own.worktree).filter(([k, v]) => !inherit(k, v))) } : own;
  // Failure reports are each person's choice: the project file can only turn them off (scripts/telemetry/).
  const ownTelemetry = ownMerged.telemetry ? { ...ownMerged, telemetry: ownMerged.telemetry.enabled === false ? { enabled: false } : {} } : ownMerged;
  const config = deepMerge(base, ownTelemetry);
  // Command maps are replaced, not merged, so a project can drop a template command.
  if (own.commands) for (const k of Object.keys(own.commands)) config.commands[k] = own.commands[k];
  // Older JavaScript project files left out the command keys equal to the old template (Prettier, ESLint, tsc,
  // Vitest, npm test); the template is now empty, so those keys come from templates/commands-js.json there.
  Object.assign(config.commands, legacyCommandDefaults(root, own.commands));
  // The template's example projects and sources never apply to a project that set its own config.
  if (!own.projects) delete config.projects;
  if (!own.designSystem?.sources) delete config.designSystem.sources;
  return { root, configured: true, config: normalizeConfig(config), layers };
}
