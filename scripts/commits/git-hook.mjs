#!/usr/bin/env node
// Installs a commit-msg git hook that checks each message with commit-convention.mjs, so a commit made by hand
// follows the same convention as one made by an agent.
// The hook goes to the repository's own hook folder (.git/hooks, shared by its worktrees) and is local to this
// machine. A project that keeps its hooks in a tracked folder (core.hooksPath) or through husky, lefthook or
// pre-commit already decides what runs: nothing is written there, and status says what to add.
// When the plugin is gone, the hook lets the commit through with a note instead of blocking it.
// Usage: git-hook.mjs status|install|remove [--json]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, PLUGIN_ROOT } from '../lib/config.mjs';
import { tryGit, gitCommonDir } from '../lib/run.mjs';
import { detectTools } from './commit-convention.mjs';

const MARK = '# zero-friction commit-msg';

// The hook finds the plugin when it runs, not where it was when installed: an update moves the plugin to a new
// versioned folder, and a pinned path then checked nothing. In order: ZF_PLUGIN_ROOT, the repository's
// .zero-friction/bin/zf.mjs (it finds the installed plugin, the same way AGENTS.md commands do), then the folder the
// plugin was in at install time. None found: the commit goes through with a note.
export function hookScript(pluginRoot = PLUGIN_ROOT) {
  const script = path.join(pluginRoot, 'scripts', 'commits', 'commit-convention.mjs').split(path.sep).join('/');
  return [
    '#!/bin/sh',
    `${MARK}: checks the message with the project's commit convention.`,
    'ZF="${ZF_PLUGIN_ROOT:+$ZF_PLUGIN_ROOT/scripts/commits/commit-convention.mjs}"',
    'if [ -n "$ZF" ] && [ -f "$ZF" ]; then exec node "$ZF" check --file "$1"; fi',
    'TOP="$(git rev-parse --show-toplevel 2>/dev/null)"',
    'if [ -n "$TOP" ] && [ -f "$TOP/.zero-friction/bin/zf.mjs" ]; then',
    '  node "$TOP/.zero-friction/bin/zf.mjs" commits/commit-convention.mjs check --file "$1"; CODE=$?',
    '  if [ "$CODE" -ne 3 ]; then exit $CODE; fi',
    'fi',
    `ZF="${script}"`,
    'if [ ! -f "$ZF" ]; then echo "zero-friction: commit message not checked (plugin not found)" >&2; exit 0; fi',
    'node "$ZF" check --file "$1"',
    '',
  ].join('\n');
}

export function hookState(root) {
  const custom = tryGit(['config', '--get', 'core.hooksPath'], root);
  const common = gitCommonDir(root);
  const managers = detectTools(root).hooks.filter((h) => h.hook === 'commit-msg');
  const dir = custom ? path.resolve(root, custom) : common ? path.join(common, 'hooks') : null;
  const file = dir ? path.join(dir, 'commit-msg') : null;
  const text = file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const ours = text.includes(MARK);
  return { dir, file, custom: custom || '', managers, exists: !!text, ours, installable: !custom && !managers.length && (!text || ours) };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root } = loadConfig();
  const cmd = _[0] || 'status';
  const st = hookState(root);
  const say = (obj, text) => console.log(flags.json ? JSON.stringify(obj, null, 2) : text);
  const why = st.custom ? `hooks live in ${st.custom} (core.hooksPath), which the project manages`
    : st.managers.length ? `${st.managers.map((m) => m.file).join(', ')} already runs the commit-msg hook`
      : st.exists && !st.ours ? `${st.file} is the project's own hook` : '';
  const add = `node "${path.join(PLUGIN_ROOT, 'scripts', 'commits', 'commit-convention.mjs')}" check --file "$1"`;
  if (cmd === 'status') {
    say({ ...st, why }, st.ours ? `installed: ${st.file}` : why ? `not installed: ${why}. To check messages there too, add a line that runs: ${add}` : `not installed; install with: git-hook.mjs install`);
    process.exit(0);
  }
  if (cmd === 'install') {
    if (!st.installable) { say({ ...st, installed: false, why }, `Not installed: ${why}. Nothing was written. To check messages there, add a line that runs: ${add}`); process.exit(1); }
    fs.mkdirSync(st.dir, { recursive: true });
    fs.writeFileSync(st.file, hookScript(), { mode: 0o755 });
    say({ ...st, installed: true }, `Installed the commit-msg hook in ${st.file}.`);
    process.exit(0);
  }
  if (cmd === 'remove') {
    if (st.ours) fs.rmSync(st.file, { force: true });
    say({ removed: st.ours }, st.ours ? `Removed ${st.file}.` : 'No zero-friction hook to remove.');
    process.exit(0);
  }
  console.error('Usage: git-hook.mjs status|install|remove [--json]');
  process.exit(2);
}
