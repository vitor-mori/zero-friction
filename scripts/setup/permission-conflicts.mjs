#!/usr/bin/env node
// Finds the Claude Code permission rules that turn away a command the flow runs. A project denied
// Bash(node scripts/release/*) and the session could not validate its changelog; a deny on Bash(pnpm release*) also
// stopped a context-mode script only because the text appeared inside it.
// Reads permissions.deny and permissions.ask from the project's .claude/settings.json and .claude/settings.local.json
// and from the user's ~/.claude/settings.json (or CLAUDE_CONFIG_DIR), and checks them against every command in the
// config (commands, each project's commands, gitHost.push, worktree.install) and the plugin's own `node <script>` call.
// Usage: permission-conflicts.mjs [--root <dir>] [--json]
// Exit: 0 none, 1 at least one conflict.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, PLUGIN_ROOT } from '../lib/config.mjs';

// The settings files with their rules: [{ file, deny: [...], ask: [...] }].
export function permissionRules(root, env = process.env) {
  const userDir = env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(os.homedir(), '.claude');
  const files = [path.join(root, '.claude', 'settings.json'), path.join(root, '.claude', 'settings.local.json'), path.join(userDir, 'settings.json')];
  return files.filter((f) => fs.existsSync(f)).map((file) => {
    let p = {};
    try { p = JSON.parse(fs.readFileSync(file, 'utf8')).permissions || {}; } catch {}
    return { file, deny: p.deny || [], ask: p.ask || [] };
  });
}

// A Bash(...) rule as Claude Code reads it: "prefix:*" matches by prefix, "*" anywhere is a wildcard, else the whole
// command. Rules for other tools return false.
export function ruleMatches(rule, command) {
  const m = String(rule).match(/^Bash\((.*)\)$/s);
  if (!m) return false;
  const body = m[1].trim();
  const cmd = String(command).trim();
  if (!body) return true;
  if (body.endsWith(':*')) return cmd.startsWith(body.slice(0, -2));
  const rx = new RegExp(`^${body.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's');
  return rx.test(cmd);
}

// Every command string the flow runs for this project: [{ where, command }].
export function flowCommands(config) {
  const out = [];
  const walk = (v, where) => {
    if (typeof v === 'string') { if (v.trim()) out.push({ where, command: v.replaceAll('{files}', 'a.ts').replaceAll('{file}', 'a.ts') }); }
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${where}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x?.command ?? x, `${where}.${k}`);
  };
  walk(config.commands || {}, 'commands');
  for (const p of config.projects || []) walk(p.commands || {}, `projects.${p.name}.commands`);
  walk(config.gitHost?.push || '', 'gitHost.push');
  walk(config.worktree?.install || '', 'worktree.install');
  out.push({ where: 'plugin scripts', command: `node "${PLUGIN_ROOT}/scripts/delivery/status.mjs"` });
  return out;
}

export function permissionConflicts(root, config, env) {
  const cmds = flowCommands(config);
  const found = [];
  for (const r of permissionRules(root, env)) for (const kind of ['deny', 'ask']) for (const rule of r[kind]) for (const c of cmds) {
    if (ruleMatches(rule, c.command)) found.push({ file: r.file, kind, rule, where: c.where, command: c.command });
  }
  return found;
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig(typeof flags.root === 'string' ? flags.root : process.cwd());
  const found = permissionConflicts(root, config);
  if (flags.json) console.log(JSON.stringify(found, null, 2));
  else if (!found.length) console.log('No permission rule turns away a command the flow runs.');
  else for (const f of found) console.log(`${f.kind} ${f.rule} (${f.file}) matches ${f.where}: ${f.command}`);
  process.exit(found.length ? 1 : 0);
}
