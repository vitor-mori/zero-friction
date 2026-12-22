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
//   pack MCPs  the official MCP servers the installed stack packs name, added only when missing.
// Exit codes: 0 done or nothing to do, 1 a step failed, 2 usage.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { loadPacks } from './detect-stacks.mjs';

const IS_WIN = process.platform === 'win32';
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// Where installers put binaries even before PATH knows them.
export const extraBinDirs = (home = os.homedir()) => [path.join(home, '.local', 'bin'), path.join(home, '.cargo', 'bin'), path.join(home, '.codegraph', 'bin')];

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
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout: 20000, shell: IS_WIN, ...opts });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
};

export const DEFAULTS = { rtk: { enabled: false, mode: 'auto' }, codegraph: { enabled: true, promptHook: false, telemetry: false }, mcp: { enabled: true }, cloud: { install: [] } };
export const addonsConfig = (config) => {
  const a = config.addons || {};
  return Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, { ...v, ...(a[k] || {}) }]));
};

// What is on this machine and wired in this project.
export function check(root, config, env = process.env, home = os.homedir()) {
  const dirs = extraBinDirs(home);
  const rtkBin = which('rtk', env, dirs);
  // A crate on crates.io is also called rtk: the real one answers `rtk gain`.
  const rtkReal = rtkBin ? runOut(rtkBin, ['gain'], { env }).ok || /\bgain\b/.test(runOut(rtkBin, ['--help'], { env }).out) : false;
  // Probed by output, not exit code: rtk rewrite prints the rewritten command and may exit non-zero.
  const rtkRewrite = rtkBin && rtkReal ? /^rtk\s+git status\b/.test(spawnSync(rtkBin, ['rewrite', 'git status'], { encoding: 'utf8', timeout: 5000, env, shell: IS_WIN }).stdout?.trim() || '') : false;
  const claudeHome = env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(home, '.claude');
  const globalSettings = fs.existsSync(path.join(claudeHome, 'settings.json')) ? fs.readFileSync(path.join(claudeHome, 'settings.json'), 'utf8') : '';
  const cgBin = which('codegraph', env, dirs);
  const projectSettings = readJson(path.join(root, '.claude', 'settings.json')) || {};
  const mcp = readJson(path.join(root, '.mcp.json'))?.mcpServers || {};
  const userMcp = readJson(path.join(home, '.claude.json')) || {};
  const userMcpNames = new Set([...Object.keys(userMcp.mcpServers || {}), ...Object.keys(userMcp.projects?.[root]?.mcpServers || {})]);
  const pkg = readJson(path.join(root, 'package.json')) || {};
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const enabled = { ...(readJson(path.join(claudeHome, 'settings.json'))?.enabledPlugins || {}), ...(projectSettings.enabledPlugins || {}) };
  // Present: an MCP server of that name in .mcp.json or ~/.claude.json, the package an `npx <tool> add <pkg>` installs,
  // or the plugin a `claude plugin install <name>@...` enables.
  const present = (m) => {
    if (mcp[m.name] || userMcpNames.has(m.name)) return true;
    const add = /npx \S+ add (\S+)/.exec(m.install || '');
    if (add && deps[add[1]]) return true;
    const plug = /claude plugin install (\S+)/.exec(m.install || '');
    return !!(plug && Object.keys(enabled).some((k) => k === plug[1] && enabled[k]));
  };
  const promptHook = JSON.stringify(projectSettings.hooks?.UserPromptSubmit || []).includes('codegraph prompt-hook');
  const packs = loadPacks().filter((p) => p.mcp?.name && Object.values(config.stackSkills || {}).flat().concat((config.projects || []).flatMap((x) => [].concat(x.stackSkills ? (Array.isArray(x.stackSkills) ? x.stackSkills : Object.values(x.stackSkills).flat()) : []))).includes(p.skill));
  return {
    rtk: { bin: rtkBin, real: !!rtkReal, version: rtkBin ? runOut(rtkBin, ['--version'], { env }).out.split('\n')[0] : null, rewrite: !!rtkRewrite, globalHook: /rtk/.test(globalSettings) || fs.existsSync(path.join(claudeHome, 'hooks', 'rtk-rewrite.sh')) },
    codegraph: { bin: cgBin, version: cgBin ? runOut(cgBin, ['--version'], { env }).out.split('\n')[0] : null, mcp: !!mcp.codegraph, index: fs.existsSync(path.join(root, '.codegraph')), promptHook, telemetry: cgBin ? !/\b(off|disabled)\b/i.test(runOut(cgBin, ['telemetry', 'status'], { env }).out) : null },
    mcp: packs.map((p) => ({ name: p.mcp.name, pack: p.skill, install: p.mcp.install, present: present({ name: p.mcp.name, install: p.mcp.install }) })),
    remote: env.CLAUDE_CODE_REMOTE === 'true',
  };
}

// Install commands per OS, from each tool's own docs. Never `cargo install rtk`: that crate is another tool.
export function installCommand(tool, { platform = process.platform, env = process.env, hasBrew = !!which('brew', env), hasNpm = !!which('npm', env), hasCurl = !!which('curl', env) } = {}) {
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
  return null;
}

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
  const pathEnv = { ...env, PATH: [...extraBinDirs(home), env.PATH].join(path.delimiter) };
  const done = [];
  for (const s of steps) {
    if (s.kind === 'note') { done.push({ ...s, ok: true }); continue; }
    if (s.fn === 'removePromptHook') { done.push({ ...s, ok: true, changed: removePromptHook(root) }); continue; }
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
  return lines.join('\n') + '\n';
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const cmd = _[0];
  const { root, config } = loadConfig(flags.root || process.cwd());
  const state = check(root, config);
  const print = (v, text) => console.log(flags.json ? JSON.stringify(v, null, 2) : text);
  if (cmd === 'check') {
    print(state, [
      `rtk: ${state.rtk.bin ? `${state.rtk.version || 'installed'}${state.rtk.real ? '' : ' (another tool named rtk)'}${state.rtk.rewrite ? ', has rewrite' : ''}` : 'not installed'}${state.rtk.globalHook ? ', global hook on' : ''}`,
      `codegraph: ${state.codegraph.bin ? state.codegraph.version || 'installed' : 'not installed'}; MCP for this project ${state.codegraph.mcp ? 'on' : 'off'}; index ${state.codegraph.index ? 'built' : 'missing'}${state.codegraph.promptHook ? '; prompt hook on' : ''}`,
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
