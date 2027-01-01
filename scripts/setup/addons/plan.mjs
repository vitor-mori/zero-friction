// The steps for this machine and project (`addons.mjs plan`): each { addon, kind: install|wire|tune|note, run?, why },
// in the order rtk, codegraph, ffmpeg, companion plugins, MCP servers.
import { addonsConfig } from './settings.mjs';
import { installCommand, installCaveats } from './install-command.mjs';
import { planRtk } from './rtk.mjs';
import { planCodegraph } from './codegraph.mjs';
import { wantsFfmpeg, planFfmpeg } from './ffmpeg.mjs';
import { planCompanions } from './companions.mjs';
import { planAtlassian } from './atlassian-mcp.mjs';
import { planStackMcp } from './stack-mcp.mjs';

export function plan(state, config, { only = [], platform = process.platform, env = process.env } = {}) {
  const a = addonsConfig(config);
  const want = (k) => (!only.length || only.includes(k));
  const steps = [];
  const cmdOf = (tool) => installCommand(tool, { platform, env });
  if (want('rtk') && a.rtk.enabled) steps.push(...planRtk(state, a, cmdOf));
  if (want('codegraph') && a.codegraph.enabled) steps.push(...planCodegraph(state, a, cmdOf));
  if (want('ffmpeg') && (only.includes('ffmpeg') || wantsFfmpeg(config))) steps.push(...planFfmpeg(state, cmdOf));
  // A state without `plugins` (an older check) says nothing about them: no step rather than a needless install.
  if (want('plugins') && a.plugins.enabled && state.plugins) steps.push(...planCompanions(state, a, env));
  if (want('mcp') && a.mcp.enabled) steps.push(...planAtlassian(state, config));
  if (want('mcp') && a.mcp.enabled) steps.push(...planStackMcp(state));
  // Each install line names what it accepts or runs beyond the install, so the briefing's yes covers it knowingly.
  return steps.map((s) => { const c = s.kind === 'install' ? installCaveats(s.run) : []; return c.length ? { ...s, why: `${s.why}; ${c.join('; ')}` } : s; });
}
