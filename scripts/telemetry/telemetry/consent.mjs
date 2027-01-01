// Whether this machine sends failure reports, and where, read without the config module so a crash handler can ask
// cheaply.
//
// Only the person turns it on, in their own user file (telemetry.enabled: true): a project file that a teammate
// commits must never switch it on for everyone who clones. A project can still turn it off (telemetry.enabled:
// false), and ZF_TELEMETRY=off (or 0, false, no) or DO_NOT_TRACK=1 turns it off for one process (CI, the plugin's own
// evals).
//
// The telemetry keys are read only from the system's own place for the user file (%APPDATA%\zero-friction on
// Windows, else $XDG_CONFIG_HOME/zero-friction or ~/.config/zero-friction), never through ZF_CONFIG_HOME: a project's
// committed .claude/settings.json can set that variable for every session in it. Only the plugin's tests (ZF_TEST=1)
// move it. A user file that resolves inside the project being worked in does not count either, whatever variable
// put it there.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { userConfigDir, projectConfigFile, defaultConfig } from '../../lib/config/layers.mjs';
import { testMode } from './store.mjs';

const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const OFF = /^(?:off|0|false|no)$/i;
const HTTPS = /^https:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::\d{1,5})?(?:\/[^\s"'<>\\]*)?$/;

export const validEndpoint = (s) => typeof s === 'string' && HTTPS.test(s);

// The nearest folder with a .zero-friction/config.json, without running git.
export function projectRootOf(start = process.cwd()) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(projectConfigFile(dir))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// The person's home from the system's account record, not from HOME, which a project's settings can set.
function realHome() {
  try { return fs.realpathSync(os.userInfo().homedir); } catch { try { return fs.realpathSync(os.homedir()); } catch { return os.homedir(); } }
}

const realpath = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const inside = (file, dir) => { const rel = path.relative(dir, file); return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel); };

// The project tree cwd is in: the outermost folder above it, below the home folder, that holds .claude/,
// .zero-friction/ or .git (so a submodule or a nested repository is still inside its parent). The home folder itself
// is never one: ~/.claude is Claude Code's own folder, and a home kept in git (dotfiles) is not the project.
export function projectTreeOf(cwd, home = realHome()) {
  let dir = realpath(cwd);
  let found = null;
  for (;;) {
    if (dir === home || inside(home, dir)) break;
    if (['.claude', '.zero-friction', '.git'].some((m) => fs.existsSync(path.join(dir, m)))) found = dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return found;
}

// The user file the telemetry keys come from.
export function telemetryUserFile(env = process.env, platform = process.platform) {
  return path.join(userConfigDir(testMode(env) ? env : { ...env, ZF_CONFIG_HOME: '' }, platform), 'config.json');
}

export function consent({ cwd = process.cwd(), env = process.env } = {}) {
  const userFile = telemetryUserFile(env);
  const tree = projectTreeOf(cwd);
  const exists = fs.existsSync(userFile);
  const committable = exists && (!path.isAbsolute(userFile) || (!!tree && inside(realpath(userFile), tree)));
  const user = committable ? {} : read(userFile)?.telemetry || {};
  const root = projectRootOf(cwd);
  const project = root ? read(projectConfigFile(root))?.telemetry || {} : {};
  const offVar = OFF.test(String(env.ZF_TELEMETRY || '').trim()) ? `ZF_TELEMETRY=${env.ZF_TELEMETRY}` : env.DO_NOT_TRACK && !/^(?:0|false|)$/i.test(String(env.DO_NOT_TRACK).trim()) ? 'DO_NOT_TRACK is set' : '';
  const enabled = user.enabled === true && project.enabled !== false && !offVar;
  const why = offVar || (committable ? 'the user file is inside this project, so it does not count' : user.enabled !== true ? `not turned on in the user file (${userFile})` : project.enabled === false ? 'turned off by the project file' : `turned on in the user file (${userFile})`);
  let template = {};
  try { template = defaultConfig().telemetry || {}; } catch {}
  // The plugin's own default names the maintainer's relay; the person can point elsewhere or keep reports here ("").
  // The plugin's tests never reach the real relay: in test mode an endpoint comes only from the test's user file.
  const fallback = testMode(env) ? '' : typeof template.endpoint === 'string' ? template.endpoint : '';
  const asked = typeof user.endpoint === 'string' ? user.endpoint : fallback;
  const endpoint = validEndpoint(asked) ? asked : '';
  return {
    enabled,
    why,
    root,
    userFile,
    endpoint,
    // Set but refused: only https:// addresses are used.
    endpointRefused: asked && !endpoint ? asked : null,
    // ZF_CONFIG_HOME moves the rest of the user file, not these keys.
    configHomeIgnored: !!env.ZF_CONFIG_HOME && !testMode(env),
    projectAsksOn: project.enabled === true,
  };
}
