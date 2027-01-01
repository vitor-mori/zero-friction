#!/usr/bin/env node
// The add-ons setup turns on, found, installed and wired by script, so that once the person says yes in the
// briefing the rest runs unattended on Windows, macOS, Linux and in Claude Code on the web.
//   addons.mjs check [--json]                 read-only: each add-on's binary, version and wiring in this project
//   addons.mjs plan [--only rtk,codegraph] [--json]   read-only: the commands apply would run here, skipping what exists
//   addons.mjs apply [--only ...] [--json]    runs the plan; setup calls it only after the briefing's yes
//   addons.mjs cloud-script                   a setup script for a Claude Code cloud environment (cached between sessions)
// Add-ons and what the plugin changes about them (config key `addons`, user or project layer), one module each in
// addons/:
//   rtk        compacts shell output. Mode "plugin-hook" (default when `rtk rewrite` exists): the plugin's own Bash hook
//              asks rtk to rewrite each command, only in projects where addons.rtk.enabled is true, and writes nothing
//              global. Mode "global": `rtk init -g --hook-only --auto-patch`, the hook alone, without RTK's long command
//              list in ~/.claude. The commands agents read come from the AGENTS.md block, built from the project.
//   codegraph  code graph and MCP server, off until the person's yes (addons.codegraph.enabled; a third-party installer:
//              npm's published package first, the vendor's script only without npm), wired for this project only
//              (.mcp.json, .claude/settings.json, its marker block in .claude/CLAUDE.md, .codegraph/ in .gitignore). Its prompt hook (runs on every prompt; `codegraph.cmd prompt-hook` on
//              Windows) is removed unless addons.codegraph.promptHook is true, and telemetry is turned off unless
//              addons.codegraph.telemetry is true. A kept codegraph hook spelled for one system moves to
//              .claude/settings.local.json in this machine's spelling (portableCodegraphHooks).
//   ffmpeg     joins evidence video scenes, lays captions and cards, makes mp4 and adds music. Installed with the system's
//              package manager (winget, Scoop or Chocolatey; Homebrew; apt, dnf, pacman, zypper or apk). Wanted when
//              addons.ffmpeg.enabled is true, or when it is unset and the project records evidence videos (ui.storybookUrl or
//              ui.playgrounds set and evidence.video.enabled not false). A stale evidence.ffmpeg or ZF_FFMPEG path is
//              reported and the ffmpeg on PATH is used instead.
//   pack MCPs  the official MCP servers the installed stack packs name, added only when missing (stack-mcp.mjs); an entry
//              that installs a whole Claude Code plugin is named as a plugin in the plan.
// Each install line of the plan names what its command runs or accepts beyond the install (a vendor script piped to a
// shell, PowerShell's policy bypassed, winget accepting a license), so the briefing shows it before the yes.
//   plugins    companion Claude Code plugins (COMPANIONS: context-mode). Not declared as plugin dependencies on purpose:
//              Claude Code refuses a plugin whose dependency is missing or turned off, so an eval could not run with
//              context-mode off, and a machine without it would lose every hook and skill. Installed with project
//              scope when missing (marketplace first); addons.plugins.skip names the ones a project does not want.
//   atlassian  the Atlassian Rovo MCP server: a server on the v1 endpoints (mcp.atlassian.com/v1/sse, /v1/mcp, /v1/mcp/authv2),
//              which Atlassian switches to v2 on 2027-03-01, is moved now to https://mcp.atlassian.com/v2/mcp in the same
//              scope; a tracker or git host connected through the Atlassian MCP with no server gets one (user scope). An
//              OAuth server is removed and added again, and needs a new login (/mcp or `claude mcp login <name>`), since
//              v2 is a new OAuth resource. A server that sends its own auth headers (API token as Basic, service account
//              key as Bearer, both documented for v2) keeps them: moveAtlassianServer rewrites only its url and type in
//              the JSON, so no secret goes through a command line or the plan's output. v2 takes API tokens only when an
//              org admin turns API-token auth on; the delete_jira and manage_jira groups stay OAuth-only.
// Exit codes: 0 done or nothing to do, 1 a step failed, 2 usage.
import os from 'node:os';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { addonsConfig } from './addons/settings.mjs';
import { wantsFfmpeg } from './addons/ffmpeg.mjs';
import { ATLASSIAN_V2 } from './addons/atlassian-mcp.mjs';
import { check } from './addons/check.mjs';
import { plan } from './addons/plan.mjs';
import { apply } from './addons/apply.mjs';
import { cloudScript } from './addons/cloud-script.mjs';

export { COMPANIONS } from './addons/companions.mjs';
export { ATLASSIAN_V2, atlassianServers, moveAtlassianServer } from './addons/atlassian-mcp.mjs';
export { extraBinDirs, which } from './addons/bins.mjs';
export { DEFAULTS, addonsConfig } from './addons/settings.mjs';
export { recordsVideo, wantsFfmpeg, ffmpegInstall, FFMPEG_BY_HAND } from './addons/ffmpeg.mjs';
export { installCommand } from './addons/install-command.mjs';
export { removePromptHook, portableCodegraphHooks, isPromptHook, codegraphHooks } from './addons/codegraph.mjs';
export { check, plan, apply, cloudScript };

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const cmd = _[0];
  const { root, config, layers } = loadConfig(flags.root || process.cwd());
  const state = check(root, config, process.env, os.homedir(), layers);
  const print = (v, text) => console.log(flags.json ? JSON.stringify(v, null, 2) : text);
  if (cmd === 'check') {
    print(state, [
      `rtk: ${state.rtk.bin ? `${state.rtk.version || 'installed'}${state.rtk.real ? '' : ' (another tool named rtk)'}${state.rtk.rewrite ? ', has rewrite' : ''}` : 'not installed'}${state.rtk.globalHook ? ', global hook on' : ''}`,
      `codegraph: ${state.codegraph.bin ? state.codegraph.version || 'installed' : 'not installed'}; MCP for this project ${state.codegraph.mcp ? 'on' : 'off'}; index ${state.codegraph.index ? 'built' : 'missing'}${state.codegraph.promptHook ? '; prompt hook on' : ''}${state.codegraph.hooks.filter((h) => h.osSpecific).map((h) => `; hook \`${h.command}\` (${h.event}) runs on one system only`).join('')}`,
      `ffmpeg: ${state.ffmpeg.bin ? `${state.ffmpeg.bin} (${state.ffmpeg.source})` : 'not found'}${wantsFfmpeg(config) ? '' : ', not needed here (no evidence videos)'}${state.ffmpeg.stale.map((x) => `; ${x.from} points to ${x.path}, which no longer exists`).join('')}`,
      ...state.atlassian.map((x) => `${x.name} (Atlassian MCP, ${x.scope} scope): ${x.legacy ? `v1 endpoint ${x.url}, switched to v2 by Atlassian on 2027-03-01; move it now to ${ATLASSIAN_V2}${x.headers ? ' (keeps its auth headers)' : ' (then log in again)'}` : x.url}`),
      ...state.plugins.map((c) => `${c.id}: ${c.installed ? (c.enabled ? 'installed' : 'installed, turned off') : 'not installed'}${addonsConfig(config).plugins.skip.includes(c.id) ? ' (skipped by addons.plugins.skip)' : ''}`),
      ...state.mcp.map((m) => `${m.name} (${m.pack}${m.kind === 'plugin' ? ', a Claude Code plugin' : ', MCP server'}): ${m.present ? 'on' : 'missing'}`),
    ].join('\n'));
  } else if (cmd === 'plan' || cmd === 'apply') {
    const steps = plan(state, config, { only: list(flags.only) });
    if (cmd === 'plan') print(steps, steps.length ? steps.map((s) => `${s.addon} ${s.kind}: ${s.run || s.fn || ''}${s.run || s.fn ? ' — ' : ''}${s.why}`).join('\n') : 'Nothing to do: every add-on chosen is installed and wired.');
    else {
      const done = apply(root, steps);
      print(done, done.map((s) => `${s.ok ? 'ok  ' : 'FAIL'} ${s.addon} ${s.kind}: ${s.run || s.fn || s.why}${s.ok ? '' : `\n     ${s.output}`}`).join('\n') || 'Nothing to do.');
      process.exit(done.some((s) => !s.ok) ? 1 : 0);
    }
  } else if (cmd === 'cloud-script') process.stdout.write(cloudScript(config));
  else { console.error('Usage: addons.mjs check | plan [--only a,b] | apply [--only a,b] | cloud-script  [--json]'); process.exit(2); }
}
