#!/usr/bin/env node
// The add-ons setup turns on, found, installed and wired by script, so that once the person says yes in the
// briefing the rest runs unattended on Windows, macOS, Linux and in Claude Code on the web.
//   addons.mjs check [--json]                 read-only: each add-on's binary, version and wiring in this project
//   addons.mjs plan [--only rtk,codegraph] [--json]   read-only: the commands apply would run here, skipping what exists
//   addons.mjs apply [--only ...] [--json]    runs the plan; setup calls it only after the briefing's yes
//   addons.mjs cloud-script                   a setup script for a Claude Code cloud environment (cached between sessions)
// Add-ons and what the plugin changes about them (config key `addons`, user or project layer):
//   rtk        compacts shell output. Mode "plugin-hook" (default when `rtk rewrite` exists): the plugin's own Bash hook
//              asks rtk to rewrite each command, only in projects where addons.rtk.enabled is true, and writes nothing
//              global. Mode "global": `rtk init -g --hook-only --auto-patch`, the hook alone, without RTK's long command
//              list in ~/.claude. The commands agents read come from the AGENTS.md block, built from the project.
//   codegraph  code graph and MCP server, wired for this project only (.mcp.json, .claude/settings.json and its
//              marker block in .claude/CLAUDE.md). Its prompt hook (runs on every prompt) is removed unless
//              addons.codegraph.promptHook is true, and telemetry is turned off unless addons.codegraph.telemetry is true.
//   ffmpeg     joins evidence video scenes, lays captions and cards, makes mp4 and adds music. Installed with the system's
//              package manager (winget, Scoop or Chocolatey; Homebrew; apt, dnf, pacman, zypper or apk). Wanted when
//              addons.ffmpeg.enabled is true, or when it is unset and the project records evidence videos (ui.storybookUrl or
//              ui.playgrounds set and evidence.video.enabled not false). A stale evidence.ffmpeg or ZF_FFMPEG path is
//              reported and the ffmpeg on PATH is used instead.
//   pack MCPs  the official MCP servers the installed stack packs name, added only when missing.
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
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { loadConfig, allStackSkills } from '../lib/config.mjs';
import { loadPacks } from './detect-stacks.mjs';
import { ffmpegSource, unsetHint } from '../evidence/audio.mjs';
import { evidenceSettings } from '../lib/evidence.mjs';
import { readInstalled, samePath } from '../lib/plugin-scope.mjs';
import { readJsonOr as readJson } from '../lib/files.mjs';
import { spawnCmd } from '../lib/run.mjs';
import { readWorkspaces } from './workspace-projects.mjs';

// Plugins that go well with zero-friction, installed by setup instead of declared as dependencies.
export const COMPANIONS = [
  { id: 'context-mode@context-mode', marketplace: 'context-mode', repo: 'mksglu/context-mode', why: 'keeps large tool output out of the context window' },
];

const IS_WIN = process.platform === 'win32';
export const ATLASSIAN_V2 = 'https://mcp.atlassian.com/v2/mcp';
const ATLASSIAN_V1 = /^https?:\/\/mcp\.atlassian\.com\/v1\/(sse|mcp)(\/authv2)?\/?(\?.*)?$/;
const ATLASSIAN_ANY = /^https?:\/\/mcp\.atlassian\.com\//;

// Atlassian MCP servers in every scope Claude Code reads for this project: project (.mcp.json), local and user
// (~/.claude.json, or $CLAUDE_CONFIG_DIR/.claude.json).
export function atlassianServers(root, { home = os.homedir(), env = process.env } = {}) {
  const userFile = env.CLAUDE_CONFIG_DIR ? path.join(path.resolve(env.CLAUDE_CONFIG_DIR), '.claude.json') : path.join(home, '.claude.json');
  const user = readJson(userFile) || {};
  const scopes = [['project', readJson(path.join(root, '.mcp.json'))?.mcpServers], ['local', user.projects?.[root]?.mcpServers || user.projects?.[root.replace(/\\/g, '/')]?.mcpServers], ['user', user.mcpServers]];
  const out = [];
  for (const [scope, servers] of scopes) for (const [name, cfg] of Object.entries(servers || {})) {
    const url = cfg?.url || '';
    if (!ATLASSIAN_ANY.test(url)) continue;
    out.push({ name, scope, url, legacy: ATLASSIAN_V1.test(url), headers: !!(cfg.headers && Object.keys(cfg.headers).length) });
  }
  return out;
}

// Moves one Atlassian server to v2 in the file of its scope, keeping every other field (its headers among them).
// Returns true when the file changed. Claude Code reads the change at its next start or /mcp reconnect.
export function moveAtlassianServer(root, { name, scope }, { home = os.homedir(), env = process.env } = {}) {
  const file = scope === 'project' ? path.join(root, '.mcp.json') : env.CLAUDE_CONFIG_DIR ? path.join(path.resolve(env.CLAUDE_CONFIG_DIR), '.claude.json') : path.join(home, '.claude.json');
  const data = readJson(file);
  if (!data) return false;
  const servers = scope === 'local' ? (data.projects?.[root] || data.projects?.[root.replace(/\\/g, '/')])?.mcpServers : data.mcpServers;
  const cfg = servers?.[name];
  if (!cfg || !ATLASSIAN_V1.test(cfg.url || '')) return false;
  servers[name] = { ...cfg, type: 'http', url: ATLASSIAN_V2 };
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  return true;
}
const usesAtlassian = (config) => [config.tracker?.connection, config.gitHost?.connection].some((c) => /atlassian|rovo/i.test(String(c || '')))
  && [config.tracker?.kind, config.gitHost?.kind].some((k) => /jira|bitbucket|confluence/i.test(String(k || '')));
const q = (v) => (/^[\w.@-]+$/.test(v) ? v : JSON.stringify(v));

// Where installers put binaries even before PATH knows them.
// winget links portable packages (Gyan.FFmpeg among them) in WinGet\Links; Scoop keeps shims in ~/scoop/shims.
export const extraBinDirs = (home = os.homedir(), env = process.env, platform = process.platform) => [
  path.join(home, '.local', 'bin'), path.join(home, '.cargo', 'bin'), path.join(home, '.codegraph', 'bin'),
  ...(platform === 'win32' ? [path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links'), path.join(home, 'scoop', 'shims'), path.join(env.ProgramData || 'C:\\ProgramData', 'chocolatey', 'bin')] : []),
  ...(platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : []),
];

export function which(cmd, env = process.env, dirs = []) {
  const exts = IS_WIN ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';').concat('') : [''];
  for (const dir of [...String(env.PATH || '').split(path.delimiter), ...dirs].filter(Boolean)) {
    for (const ext of exts) {
      const p = path.join(dir, cmd + ext.toLowerCase());
      try { if (fs.statSync(p).isFile()) return p; } catch {}
    }
  }
  return null;
}

const runOut = (bin, args, opts = {}) => {
  const r = spawnCmd(bin, args, { encoding: 'utf8', timeout: 20000, ...opts });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
};

export const DEFAULTS = { rtk: { enabled: false, mode: 'auto' }, codegraph: { enabled: true, promptHook: false, telemetry: false }, ffmpeg: { enabled: 'auto' }, mcp: { enabled: true }, plugins: { enabled: true, skip: [] }, cloud: { install: [] } };
export const addonsConfig = (config) => {
  const a = config.addons || {};
  return Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, { ...v, ...(a[k] || {}) }]));
};

// Whether this project records evidence videos, so ffmpeg is wanted when addons.ffmpeg.enabled is unset ("auto").
export const recordsVideo = (config) => {
  const ui = config.ui || {};
  const hasUi = !!ui.storybookUrl || (Array.isArray(ui.playgrounds) ? ui.playgrounds.length > 0 : !!ui.playgrounds);
  return hasUi && evidenceSettings(config).video.enabled !== false;
};
export const wantsFfmpeg = (config) => {
  const e = addonsConfig(config).ffmpeg.enabled;
  return e === true || (e !== false && recordsVideo(config));
};

const safeWorkspaces = (root) => { try { return readWorkspaces(root); } catch { return []; } };

// What is on this machine and wired in this project.
export function check(root, config, env = process.env, home = os.homedir(), layers = null) {
  const dirs = extraBinDirs(home, env);
  const rtkBin = which('rtk', env, dirs);
  // A crate on crates.io is also called rtk: the real one answers `rtk gain`.
  const rtkReal = rtkBin ? runOut(rtkBin, ['gain'], { env }).ok || /\bgain\b/.test(runOut(rtkBin, ['--help'], { env }).out) : false;
  // Probed by output, not exit code: rtk rewrite prints the rewritten command and may exit non-zero.
  const rtkRewrite = rtkBin && rtkReal ? /^rtk\s+git status\b/.test(spawnCmd(rtkBin, ['rewrite', 'git status'], { encoding: 'utf8', timeout: 5000, env }).stdout?.trim() || '') : false;
  const claudeHome = env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(home, '.claude');
  const globalSettings = fs.existsSync(path.join(claudeHome, 'settings.json')) ? fs.readFileSync(path.join(claudeHome, 'settings.json'), 'utf8') : '';
  const cgBin = which('codegraph', env, dirs);
  const projectSettings = readJson(path.join(root, '.claude', 'settings.json')) || {};
  const mcp = readJson(path.join(root, '.mcp.json'))?.mcpServers || {};
  const userMcp = readJson(path.join(home, '.claude.json')) || {};
  const userMcpNames = new Set([...Object.keys(userMcp.mcpServers || {}), ...Object.keys(userMcp.projects?.[root]?.mcpServers || {})]);
  // Packages of the root package.json and of every workspace package or configured project: in a monorepo the
  // package an `npx <tool> add` installed may sit in one app's package.json.
  const pkgDirs = [...new Set(['.', ...(config.projects || []).map((p) => p.path || '.'), ...safeWorkspaces(root).map((w) => w.path)])];
  const deps = {};
  for (const dir of pkgDirs) { const pkg = readJson(path.join(root, dir, 'package.json')) || {}; Object.assign(deps, pkg.dependencies, pkg.devDependencies); }
  const enabled = { ...(readJson(path.join(claudeHome, 'settings.json'))?.enabledPlugins || {}), ...(projectSettings.enabledPlugins || {}) };
  // Present: an MCP server of that name in .mcp.json or ~/.claude.json, the package an `npx <tool> add <pkg>` installs,
  // the plugin a `claude plugin install <name>@...` enables, or a plugin in the pack's `providedBy` that bundles the
  // same server (Nx 24.2+'s nx@nx-plugins carries the Nx MCP, so adding nx-mcp too would run it twice).
  const present = (m) => {
    if (mcp[m.name] || userMcpNames.has(m.name)) return true;
    if ((m.providedBy || []).some((id) => enabled[id])) return true;
    const add = /npx \S+ add (\S+)/.exec(m.install || '');
    if (add && deps[add[1]]) return true;
    const plug = /claude plugin install (\S+)/.exec(m.install || '');
    return !!(plug && Object.keys(enabled).some((k) => k === plug[1] && enabled[k]));
  };
  const promptHook = JSON.stringify(projectSettings.hooks?.UserPromptSubmit || []).includes('codegraph prompt-hook');
  // Companion plugins: installed for this project (project or local scope here) or for the person (user scope).
  const pluginsDir = env.CLAUDE_CODE_PLUGIN_CACHE_DIR || path.join(claudeHome, 'plugins');
  const installed = readInstalled(pluginsDir)?.plugins || {};
  const known = readJson(path.join(pluginsDir, 'known_marketplaces.json')) || {};
  const companions = COMPANIONS.map((c) => {
    const recs = [].concat(installed[c.id] || []);
    const here = recs.some((r) => r.scope === 'user' || ((r.scope === 'project' || r.scope === 'local') && samePath(r.projectPath, root)));
    return { id: c.id, installed: here, enabled: enabled[c.id] !== false, marketplace: !!known[c.marketplace] };
  });
  // Companions go in the scope zero-friction itself has here (local when it was installed for this machine only).
  const own = [].concat(installed['zero-friction@zero-friction'] || []).find((r) => (r.scope === 'project' || r.scope === 'local') && samePath(r.projectPath, root));
  const pluginScope = own?.scope || 'project';
  const ff = ffmpegSource({ env, config, layers, root, dirs });
  const named = allStackSkills(config);
  const packs = loadPacks().filter((p) => p.mcp?.name && named.includes(p.skill));
  return {
    rtk: { bin: rtkBin, real: !!rtkReal, version: rtkBin ? runOut(rtkBin, ['--version'], { env }).out.split('\n')[0] : null, rewrite: !!rtkRewrite, globalHook: /rtk/.test(globalSettings) || fs.existsSync(path.join(claudeHome, 'hooks', 'rtk-rewrite.sh')) },
    codegraph: { bin: cgBin, version: cgBin ? runOut(cgBin, ['--version'], { env }).out.split('\n')[0] : null, mcp: !!mcp.codegraph, index: fs.existsSync(path.join(root, '.codegraph')), promptHook, telemetry: cgBin ? !/\b(off|disabled)\b/i.test(runOut(cgBin, ['telemetry'], { env }).out) : null },
    ffmpeg: { bin: ff.bin, source: ff.source, stale: ff.stale },
    atlassian: atlassianServers(root, { home, env }),
    plugins: companions,
    pluginScope,
    mcp: packs.map((p) => ({ name: p.mcp.name, pack: p.skill, install: p.mcp.install, present: present({ name: p.mcp.name, install: p.mcp.install, providedBy: p.mcp.providedBy }) })),
    remote: env.CLAUDE_CODE_REMOTE === 'true',
  };
}

// Install commands per OS, from each tool's own docs. Never `cargo install rtk`: that crate is another tool.
export function installCommand(tool, { platform = process.platform, env = process.env, hasBrew = !!which('brew', env), hasNpm = !!which('npm', env), hasCurl = !!which('curl', env), has = (c) => !!which(c, env), root = typeof process.getuid === 'function' && process.getuid() === 0 } = {}) {
  if (tool === 'rtk') {
    if (platform === 'win32') return 'winget install --id rtk-ai.rtk -e --accept-package-agreements --accept-source-agreements';
    if (hasBrew && platform === 'darwin') return 'brew install rtk';
    if (hasCurl) return 'curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/refs/heads/master/install.sh | sh';
    return hasBrew ? 'brew install rtk' : null;
  }
  if (tool === 'codegraph') {
    if (platform === 'win32') return 'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/colbymchenry/codegraph/main/install.ps1 | iex"';
    if (hasCurl) return 'curl -fsSL https://raw.githubusercontent.com/colbymchenry/codegraph/main/install.sh | sh';
    return hasNpm ? 'npm i -g @colbymchenry/codegraph' : null;
  }
  if (tool === 'ffmpeg') return ffmpegInstall({ platform, hasBrew, has, root });
  return null;
}

// ffmpeg through the system's package manager. On Linux the command runs as root or through `sudo -n`, which fails at
// once instead of waiting for a password the unattended apply cannot type; the note then says to run it by hand.
// Fedora's own repos ship ffmpeg-free, without the H.264 encoder evidence mp4 needs: RPM Fusion's ffmpeg is required.
export function ffmpegInstall({ platform = process.platform, hasBrew = false, has = () => false, root = false } = {}) {
  if (platform === 'win32') {
    if (has('winget')) return 'winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements';
    if (has('scoop')) return 'scoop install ffmpeg';
    if (has('choco')) return 'choco install ffmpeg -y';
    return null;
  }
  if (platform === 'darwin') return hasBrew ? 'brew install ffmpeg' : null;
  const su = root ? '' : has('sudo') ? 'sudo -n ' : null;
  if (su !== null) {
    if (has('apt-get')) return `${su}apt-get update && ${su}env DEBIAN_FRONTEND=noninteractive apt-get install -y ffmpeg`;
    if (has('dnf')) return `${su}dnf install -y ffmpeg`;
    if (has('pacman')) return `${su}pacman -S --noconfirm ffmpeg`;
    if (has('zypper')) return `${su}zypper --non-interactive install ffmpeg`;
    if (has('apk')) return `${su}apk add ffmpeg`;
  }
  return hasBrew ? 'brew install ffmpeg' : null;
}

export const FFMPEG_BY_HAND = 'install ffmpeg by hand (Windows: winget install Gyan.FFmpeg; macOS: brew install ffmpeg; Linux: the distribution\'s ffmpeg package, RPM Fusion on Fedora) or point evidence.ffmpeg in the user file to one';

// Steps for this machine and project; each { addon, kind: install|wire|tune|note, run?, why }.
export function plan(state, config, { only = [], platform = process.platform, env = process.env } = {}) {
  const a = addonsConfig(config);
  const want = (k) => (!only.length || only.includes(k));
  const steps = [];
  const cmdOf = (tool) => installCommand(tool, { platform, env });
  if (want('rtk') && a.rtk.enabled) {
    if (!state.rtk.bin || !state.rtk.real) {
      const run = cmdOf('rtk');
      steps.push(run ? { addon: 'rtk', kind: 'install', run, why: state.rtk.bin ? 'the rtk on PATH is another tool (no `rtk gain`)' : 'not installed' } : { addon: 'rtk', kind: 'note', why: 'no installer for this machine: install rtk by hand from github.com/rtk-ai/rtk' });
    }
    const mode = a.rtk.mode === 'auto' ? (state.rtk.rewrite || !state.rtk.bin ? 'plugin-hook' : 'global') : a.rtk.mode;
    if (mode === 'global' && !state.rtk.globalHook) steps.push({ addon: 'rtk', kind: 'wire', run: 'rtk init -g --hook-only --auto-patch', why: 'global hook, without the long command list (changes ~/.claude/settings.json for every project)' });
    if (mode === 'plugin-hook') steps.push({ addon: 'rtk', kind: 'note', why: 'the plugin rewrites Bash commands through `rtk rewrite` in this project only; nothing global is written' });
  }
  if (want('codegraph') && a.codegraph.enabled) {
    if (!state.codegraph.bin) { const run = cmdOf('codegraph'); steps.push(run ? { addon: 'codegraph', kind: 'install', run, why: 'not installed' } : { addon: 'codegraph', kind: 'note', why: 'no installer for this machine: install codegraph by hand' }); }
    if (!state.codegraph.mcp) steps.push({ addon: 'codegraph', kind: 'wire', run: 'codegraph install --yes --target=claude --location=local', why: 'MCP server and instructions for this project only' });
    if (!state.codegraph.index) steps.push({ addon: 'codegraph', kind: 'wire', run: 'codegraph init', why: 'build the index (.codegraph/)' });
    const wiring = steps.some((x) => x.addon === 'codegraph' && x.kind !== 'note');
    if (!a.codegraph.promptHook && (state.codegraph.promptHook || wiring)) steps.push({ addon: 'codegraph', kind: 'tune', fn: 'removePromptHook', why: 'codegraph adds a hook to every prompt; it stays off until an eval shows a gain' });
    if (!a.codegraph.telemetry && (state.codegraph.telemetry !== false || wiring)) steps.push({ addon: 'codegraph', kind: 'tune', run: 'codegraph telemetry off', why: 'usage statistics off' });
  }
  if (want('ffmpeg') && (only.includes('ffmpeg') || wantsFfmpeg(config))) {
    for (const st of state.ffmpeg?.stale || []) steps.push({ addon: 'ffmpeg', kind: 'note', why: `${st.from} points to ${st.path}, which no longer exists; ${state.ffmpeg.bin ? `using ${state.ffmpeg.bin} instead` : 'ignored'}; fix, after the person's yes: ${unsetHint(st)}` });
    if (!state.ffmpeg?.bin) { const run = cmdOf('ffmpeg'); steps.push(run ? { addon: 'ffmpeg', kind: 'install', run, why: 'not found: evidence videos need it to join scenes, lay texts, make mp4 and add music' } : { addon: 'ffmpeg', kind: 'note', why: `no package manager found: ${FFMPEG_BY_HAND}` }); }
  }
  // A state without `plugins` (an older check) says nothing about them: no step rather than a needless install.
  if (want('plugins') && a.plugins.enabled && state.plugins) for (const c of COMPANIONS) {
    if (a.plugins.skip.includes(c.id)) continue;
    const st = state.plugins.find((x) => x.id === c.id) || {};
    if (!st.installed && !which('claude', env, extraBinDirs(env.HOME || os.homedir(), env))) steps.push({ addon: 'plugins', kind: 'note', why: `${c.id} is not installed and the claude command is not on PATH: in Claude Code run /plugin marketplace add ${c.repo}, then /plugin install ${c.id}` });
    else if (!st.installed) {
      const scope = state.pluginScope || 'project';
      if (!st.marketplace) steps.push({ addon: 'plugins', kind: 'wire', run: `claude plugin marketplace add ${c.repo} --scope ${scope}`, why: `marketplace of ${c.id}` });
      steps.push({ addon: 'plugins', kind: 'install', run: `claude plugin install ${c.id} --scope ${scope}`, why: `${c.id} ${c.why}; a companion, not a dependency, so evals can turn it off` });
    } else if (!st.enabled) steps.push({ addon: 'plugins', kind: 'note', why: `${c.id} is installed but turned off in the settings; turn it on in /plugin, or add it to addons.plugins.skip` });
  }
  if (want('mcp') && a.mcp.enabled) {
    const servers = state.atlassian || [];
    for (const sv of servers.filter((x) => x.legacy)) {
      if (sv.headers) steps.push({ addon: 'mcp', kind: 'wire', fn: 'moveAtlassianServer', server: { name: sv.name, scope: sv.scope }, why: `${sv.name} (${sv.scope} scope) uses the Atlassian MCP v1 endpoint ${sv.url}, switched to v2 by Atlassian on 2027-03-01; move it now: its url becomes ${ATLASSIAN_V2} and its own auth headers stay as they are (no new login). An org admin must allow API-token auth for v2; then reconnect in /mcp` });
      else steps.push({ addon: 'mcp', kind: 'wire', run: `claude mcp remove ${q(sv.name)} --scope ${sv.scope} && claude mcp add --transport http --scope ${sv.scope} ${q(sv.name)} ${ATLASSIAN_V2}`, why: `${sv.name} (${sv.scope} scope) uses the Atlassian MCP v1 endpoint ${sv.url}, switched to v2 by Atlassian on 2027-03-01; move it now, then log in again (/mcp or \`claude mcp login ${sv.name}\`), since v2 is a new OAuth resource` });
    }
    if (!servers.length && usesAtlassian(config)) steps.push({ addon: 'mcp', kind: 'wire', run: `claude mcp add --transport http --scope user atlassian ${ATLASSIAN_V2}`, why: 'the tracker or git host connects through the Atlassian MCP and no server is set up; then log in (/mcp or `claude mcp login atlassian`)' });
  }
  if (want('mcp') && a.mcp.enabled) for (const m of state.mcp) if (!m.present && m.install) steps.push({ addon: 'mcp', kind: 'wire', run: m.install.replace(/^claude mcp add (?!--scope)/, 'claude mcp add --scope project '), why: `${m.name}, named by the ${m.pack} pack` });
  return steps;
}

// codegraph install adds `codegraph prompt-hook` to UserPromptSubmit in .claude/settings.json; remove only that entry.
export function removePromptHook(root) {
  const file = path.join(root, '.claude', 'settings.json');
  const s = readJson(file);
  if (!s?.hooks?.UserPromptSubmit) return false;
  const before = JSON.stringify(s.hooks.UserPromptSubmit);
  s.hooks.UserPromptSubmit = s.hooks.UserPromptSubmit.map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !/codegraph prompt-hook/.test(h.command || '')) })).filter((g) => g.hooks.length);
  if (!s.hooks.UserPromptSubmit.length) delete s.hooks.UserPromptSubmit;
  if (!Object.keys(s.hooks).length) delete s.hooks;
  if (JSON.stringify(s.hooks?.UserPromptSubmit || []) === before) return false;
  fs.writeFileSync(file, JSON.stringify(s, null, 2) + '\n');
  return true;
}

export function apply(root, steps, { env = process.env, home = os.homedir() } = {}) {
  const pathEnv = { ...env, PATH: [...extraBinDirs(home, env), env.PATH].join(path.delimiter) };
  const done = [];
  for (const s of steps) {
    if (s.kind === 'note') { done.push({ ...s, ok: true }); continue; }
    if (s.fn === 'removePromptHook') { done.push({ ...s, ok: true, changed: removePromptHook(root) }); continue; }
    if (s.fn === 'moveAtlassianServer') { const changed = moveAtlassianServer(root, s.server, { home, env }); done.push({ ...s, ok: changed, ...(changed ? { changed } : { output: `${s.server.name} not found on a v1 endpoint in its ${s.server.scope} scope file` }) }); continue; }
    const r = spawnSync(s.run, { cwd: root, shell: true, encoding: 'utf8', env: pathEnv, timeout: 600000 });
    done.push({ ...s, ok: r.status === 0, output: `${r.stdout || ''}${r.stderr || ''}`.trim().slice(-600) });
    if (r.status !== 0 && s.kind === 'install') break;
  }
  return done;
}

export function cloudScript(config) {
  const tools = addonsConfig(config).cloud.install;
  const lines = ['#!/bin/bash', '# Claude Code cloud environment setup script (zero-friction add-ons). Cached with the environment for about two days.', 'set -e', '[ "$CLAUDE_CODE_REMOTE" = "true" ] || exit 0'];
  if (tools.includes('rtk')) lines.push('command -v rtk >/dev/null && rtk gain >/dev/null 2>&1 || curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/refs/heads/master/install.sh | sh');
  if (tools.includes('codegraph')) lines.push('command -v codegraph >/dev/null || curl -fsSL https://raw.githubusercontent.com/colbymchenry/codegraph/main/install.sh | sh');
  if (tools.includes('plugins')) for (const c of COMPANIONS) if (!addonsConfig(config).plugins.skip.includes(c.id)) lines.push(`claude plugin marketplace add ${c.repo} --scope project >/dev/null 2>&1 || true; claude plugin install ${c.id} --scope project || true`);
  if (tools.includes('ffmpeg')) lines.push('command -v ffmpeg >/dev/null || { S=$([ "$(id -u)" = 0 ] || echo sudo -n); $S apt-get update && $S env DEBIAN_FRONTEND=noninteractive apt-get install -y ffmpeg; }');
  return lines.join('\n') + '\n';
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const cmd = _[0];
  const { root, config, layers } = loadConfig(flags.root || process.cwd());
  const state = check(root, config, process.env, os.homedir(), layers);
  const print = (v, text) => console.log(flags.json ? JSON.stringify(v, null, 2) : text);
  if (cmd === 'check') {
    print(state, [
      `rtk: ${state.rtk.bin ? `${state.rtk.version || 'installed'}${state.rtk.real ? '' : ' (another tool named rtk)'}${state.rtk.rewrite ? ', has rewrite' : ''}` : 'not installed'}${state.rtk.globalHook ? ', global hook on' : ''}`,
      `codegraph: ${state.codegraph.bin ? state.codegraph.version || 'installed' : 'not installed'}; MCP for this project ${state.codegraph.mcp ? 'on' : 'off'}; index ${state.codegraph.index ? 'built' : 'missing'}${state.codegraph.promptHook ? '; prompt hook on' : ''}`,
      `ffmpeg: ${state.ffmpeg.bin ? `${state.ffmpeg.bin} (${state.ffmpeg.source})` : 'not found'}${wantsFfmpeg(config) ? '' : ', not needed here (no evidence videos)'}${state.ffmpeg.stale.map((x) => `; ${x.from} points to ${x.path}, which no longer exists`).join('')}`,
      ...state.atlassian.map((x) => `${x.name} (Atlassian MCP, ${x.scope} scope): ${x.legacy ? `v1 endpoint ${x.url}, switched to v2 by Atlassian on 2027-03-01; move it now to ${ATLASSIAN_V2}${x.headers ? ' (keeps its auth headers)' : ' (then log in again)'}` : x.url}`),
      ...state.plugins.map((c) => `${c.id}: ${c.installed ? (c.enabled ? 'installed' : 'installed, turned off') : 'not installed'}${addonsConfig(config).plugins.skip.includes(c.id) ? ' (skipped by addons.plugins.skip)' : ''}`),
      ...state.mcp.map((m) => `${m.name} (${m.pack}): ${m.present ? 'on' : 'missing'}`),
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
