// Every Bash call runs three plugin hooks. The rtk hook asked `rtk rewrite` even when its answer was thrown away
// (Codex, auto mode after the first note), and the lint hook loaded its lint modules for every command. A lint that
// passed only because Nx's boundaries rule had no project graph now says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp } from './helpers.mjs';

const NODE_DIR = path.dirname(process.execPath);

// An rtk that writes one line per call to `log` and rewrites to `rtk <command>`.
function fakeRtk() {
  const bin = tmp('zf-rtk-');
  const log = path.join(bin, 'calls.log');
  write(bin, 'rtk', `#!/bin/sh\necho x >> "${log}"\nshift\necho "rtk $*"\n`);
  fs.chmodSync(path.join(bin, 'rtk'), 0o755);
  return { bin, calls: () => { try { return fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } } };
}

test('rtk hook: no rtk call under Codex, nor in auto mode once the note was given', { skip: process.platform === 'win32' }, () => {
  const { bin, calls } = fakeRtk();
  const on = repo({ addons: { rtk: { enabled: true } } });
  const env = { PATH: [bin, NODE_DIR, '/usr/bin', '/bin'].join(path.delimiter) };
  const input = (extra) => ({ tool_name: 'Bash', cwd: on, tool_input: { command: 'git status' }, ...extra });
  assert.match(run('hooks/rtk-rewrite.mjs', { input: input({}), env }).stdout, /rtk git status/);
  assert.equal(calls(), 1);
  run('hooks/rtk-rewrite.mjs', { input: input({ turn_id: 't1' }), env: { ...env, PLUGIN_ROOT: on, PLUGIN_DATA: bin } });
  assert.equal(calls(), 1, 'Codex: nothing asked');
  const sid = `rtk-cost-${process.pid}-${Date.now()}`;
  assert.match(run('hooks/rtk-rewrite.mjs', { input: input({ session_id: sid, permission_mode: 'auto' }), env }).stdout, /additionalContext/);
  assert.equal(calls(), 2);
  assert.equal(run('hooks/rtk-rewrite.mjs', { input: input({ session_id: sid, permission_mode: 'auto' }), env }).stdout, '');
  assert.equal(calls(), 2, 'auto mode after the note: nothing asked');
});

test('lint hook on Bash: a plain command loads nothing and answers nothing', () => {
  const root = repo({ commands: { lintFile: { '**/*.js': 'node -e "process.exit(1)" {file}' }, formatFile: {}, affectedChecks: [] } });
  const r = run('hooks/lint-file.mjs', { input: { tool_name: 'Bash', cwd: root, session_id: 'plain', tool_input: { command: 'ls -la' } } });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
  // The modules a plain command does not need are loaded with import() only: the static imports stay two.
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'hooks', 'lint-file.mjs'), 'utf8');
  const statics = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]).filter((m) => !m.startsWith('node:'));
  assert.deepEqual(statics, ['../scripts/lib/hookio.mjs', '../scripts/telemetry/telemetry/flow.mjs']);
});

test('lint hook: a lint that passed because Nx had no project graph asks to warm it and lint again', () => {
  const warn = 'node -e "console.log(\'warning No cached ProjectGraph is available. The rule will be skipped.\')" {file}';
  const root = repo({ commands: { lintFile: { '**/*.ts': warn }, formatFile: {}, affectedChecks: [] } });
  const file = write(root, 'libs/a/src/a.ts', 'export const a = 1;\n');
  const edit = () => run('hooks/lint-file.mjs', { input: { tool_name: 'Write', cwd: root, session_id: 'graph', tool_input: { file_path: file } } });
  assert.equal(edit().stdout, '', 'not an Nx workspace: nothing to say');
  write(root, 'nx.json', '{}\n');
  const r = edit();
  assert.equal(r.code, 0);
  assert.match(r.json.hookSpecificOutput.additionalContext, /no project graph is cached yet .*Run `nx show projects` once/);
});
