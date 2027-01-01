#!/usr/bin/env node
// zero-friction as a Gemini CLI extension. Gemini reads an extension's hooks from hooks/hooks.json, the same path
// as Claude Code's (in its own format), so the extension cannot be the plugin folder itself: this script builds it
// in a folder of its own and links it into Gemini CLI.
//   gemini-extension.json  name and version of the plugin
//   hooks/hooks.json       session start, write guard, per-file lint and exit checks, in Gemini's event names
//   run-hook.mjs           finds the installed plugin and runs the hook (stays right when the plugin moves)
//   skills/                copies of the plugin's skills, refreshed at session start when the plugin's version changes
//
// Usage: gemini-extension.mjs build [--dir <folder>] [--link] [--json]
//   --dir   where to build it (default ~/.zero-friction/gemini/zero-friction)
//   --link  also run `gemini extensions link <folder>` (once is enough: later builds show up in the same place)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { spawnCmd } from '../lib/run.mjs';
import { PLUGIN_ROOT } from '../lib/config.mjs';

export const DEFAULT_DIR = path.join(os.homedir(), '.zero-friction', 'gemini', 'zero-friction');

const hook = (name, timeoutSec) => ({ type: 'command', command: `node "\${extensionPath}\${/}run-hook.mjs" ${name}`, timeout: timeoutSec * 1000 });

// The plugin's four main hooks in Gemini CLI's events and tool names (its `hooks migrate --from-claude` table), and
// the failure report's background send at session start (it does nothing while reports are off).
export const GEMINI_HOOKS = {
  SessionStart: [{ hooks: [{ name: 'zero-friction-session-start', ...hook('session-start', 15) }, { name: 'zero-friction-telemetry', ...hook('telemetry', 10) }] }],
  BeforeTool: [{ matcher: 'write_file|replace|run_shell_command', hooks: [{ name: 'zero-friction-write-guard', ...hook('write-guard', 30) }] }],
  AfterTool: [{ matcher: 'write_file|replace', hooks: [{ name: 'zero-friction-lint-file', ...hook('lint-file', 120) }] }],
  AfterAgent: [{ hooks: [{ name: 'zero-friction-exit-gate', ...hook('exit-gate', 600) }] }],
};

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name); const b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
  }
}

// Writes the extension into `dir` from the plugin in `root`. Returns { dir, version, skills }.
export function buildExtension(dir = DEFAULT_DIR, root = PLUGIN_ROOT) {
  const plugin = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
  fs.mkdirSync(path.join(dir, 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'gemini-extension.json'), JSON.stringify({ name: 'zero-friction', version: plugin.version, description: 'zero-friction for Gemini CLI: the plugin\'s skills and its quality hooks (session start, write guard, per-file lint, exit checks). Built by scripts/setup/gemini-extension.mjs; do not edit.' }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'hooks', 'hooks.json'), JSON.stringify({ hooks: GEMINI_HOOKS }, null, 2) + '\n');
  fs.copyFileSync(path.join(root, 'scripts', 'setup', 'templates', 'gemini-run-hook.mjs'), path.join(dir, 'run-hook.mjs'));
  fs.writeFileSync(path.join(dir, 'plugin-root.json'), JSON.stringify({ root: path.resolve(root) }, null, 2) + '\n');
  // Skills are copied whole each time, so a skill the plugin dropped goes too.
  const tmp = `${path.join(dir, 'skills')}.zf-${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  copyDir(path.join(root, 'skills'), tmp);
  fs.rmSync(path.join(dir, 'skills'), { recursive: true, force: true });
  fs.renameSync(tmp, path.join(dir, 'skills'));
  return { dir, version: plugin.version, skills: fs.readdirSync(path.join(dir, 'skills')).length };
}

export function linkExtension(dir, run = (args) => spawnCmd('gemini', args, { encoding: 'utf8', input: 'y\n', timeout: 60000 })) {
  const r = run(['extensions', 'link', dir, '--consent']);
  const output = `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`.trim();
  return { ok: r.status === 0 || /already (installed|linked)/i.test(output), output };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['link', 'json']);
  if ((_[0] || 'build') !== 'build') { console.error('Usage: gemini-extension.mjs build [--dir <folder>] [--link] [--json]'); process.exit(2); }
  const r = buildExtension(typeof flags.dir === 'string' ? path.resolve(flags.dir) : DEFAULT_DIR);
  const link = flags.link ? linkExtension(r.dir) : null;
  if (flags.json) console.log(JSON.stringify({ ...r, link }, null, 2));
  else {
    console.log(`Built the Gemini CLI extension ${r.version} in ${r.dir} (${r.skills} skills).`);
    if (link) console.log(link.ok ? 'Linked into Gemini CLI.' : `Linking failed: ${link.output}\nRun: gemini extensions link "${r.dir}"`);
    else console.log(`Link it once: gemini extensions link "${r.dir}"`);
  }
  if (link && !link.ok) process.exit(1);
}
