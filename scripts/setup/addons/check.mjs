// What is on this machine and wired in this project, for every add-on (`addons.mjs check`).
import os from 'node:os';
import path from 'node:path';
import { ffmpegSource } from '../../evidence/audio.mjs';
import { readJsonOr as readJson } from '../../lib/files.mjs';
import { extraBinDirs } from './bins.mjs';
import { checkRtk } from './rtk.mjs';
import { checkCodegraph } from './codegraph.mjs';
import { atlassianServers } from './atlassian-mcp.mjs';
import { checkCompanions } from './companions.mjs';
import { checkStackMcp } from './stack-mcp.mjs';

export function check(root, config, env = process.env, home = os.homedir(), layers = null) {
  const dirs = extraBinDirs(home, env);
  const claudeHome = env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(home, '.claude');
  const projectSettings = readJson(path.join(root, '.claude', 'settings.json')) || {};
  const enabled = { ...(readJson(path.join(claudeHome, 'settings.json'))?.enabledPlugins || {}), ...(projectSettings.enabledPlugins || {}) };
  const ff = ffmpegSource({ env, config, layers, root, dirs });
  const { plugins, pluginScope } = checkCompanions(root, { env, claudeHome, enabled });
  return {
    rtk: checkRtk({ env, dirs, claudeHome }),
    codegraph: checkCodegraph(root, { env, dirs, projectSettings }),
    ffmpeg: { bin: ff.bin, source: ff.source, stale: ff.stale },
    atlassian: atlassianServers(root, { home, env }),
    plugins,
    pluginScope,
    mcp: checkStackMcp(root, config, { home, enabled }),
    remote: env.CLAUDE_CODE_REMOTE === 'true',
  };
}
