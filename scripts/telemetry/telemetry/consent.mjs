// Whether this machine sends failure reports, read without the config module so a crash handler can ask cheaply.
//
// Only the person turns it on, in their own user file (telemetry.enabled: true): a project file that a teammate
// commits must never switch it on for everyone who clones. A project can still turn it off (telemetry.enabled:
// false), and ZF_TELEMETRY=off turns it off for one process (CI, the plugin's own evals).
import fs from 'node:fs';
import path from 'node:path';
import { userConfigFile, projectConfigFile, defaultConfig } from '../../lib/config/layers.mjs';

const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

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

// The nearest folder above `file` that is a git checkout (has .git), or null.
function checkoutOf(file) {
  let dir = path.dirname(path.resolve(file));
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function consent({ cwd = process.cwd(), env = process.env } = {}) {
  const userFile = userConfigFile(env);
  // A user file inside the checkout being worked in is a file someone could commit, with ZF_CONFIG_HOME pointing at it
  // from the project's settings: it does not count as the person's own choice. A home folder kept in git (dotfiles)
  // is another checkout and still counts.
  const here = checkoutOf(path.join(path.resolve(cwd), 'x'));
  const committable = !!here && fs.existsSync(userFile) && checkoutOf(userFile) === here;
  const user = committable ? {} : read(userFile)?.telemetry || {};
  const root = projectRootOf(cwd);
  const project = root ? read(projectConfigFile(root))?.telemetry || {} : {};
  const off = String(env.ZF_TELEMETRY || '').toLowerCase() === 'off';
  const enabled = user.enabled === true && project.enabled !== false && !off;
  const why = off ? 'ZF_TELEMETRY=off' : committable ? 'the user file is inside this repository, so it does not count' : user.enabled !== true ? 'not turned on in the user file' : project.enabled === false ? 'turned off by the project file' : 'turned on in the user file';
  let template = {};
  try { template = defaultConfig().telemetry || {}; } catch {}
  return {
    enabled,
    why,
    root,
    via: ['auto', 'gh', 'relay', 'local'].includes(user.via) ? user.via : 'auto',
    // The plugin's own default names the relay once it is deployed; the person can point elsewhere or turn it off ("").
    endpoint: typeof user.endpoint === 'string' ? user.endpoint : typeof template.endpoint === 'string' ? template.endpoint : '',
    projectAsksOn: project.enabled === true,
  };
}

