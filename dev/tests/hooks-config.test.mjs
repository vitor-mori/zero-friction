import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PLUGIN } from './helpers.mjs';

const hooks = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks', 'hooks.json'), 'utf8')).hooks;
const handlers = Object.entries(hooks).flatMap(([event, groups]) => groups.flatMap((g) => g.hooks.map((h) => ({ event, ...h }))));

// Codex reads the same hooks.json and drops every plugin hook when onFailure holds any other value.
test('every onFailure value in hooks.json is continue or block', () => {
  for (const h of handlers) if ('onFailure' in h) assert.ok(['continue', 'block'].includes(h.onFailure), `${h.event}: ${h.onFailure}`);
});

// Claude Code ignores onFailure on Stop and SubagentStop, while Codex applies it there and would hold the turn on a crash.
test('onFailure block stays off the Stop and SubagentStop hooks', () => {
  for (const h of handlers) if (h.onFailure === 'block') assert.ok(!['Stop', 'SubagentStop'].includes(h.event), h.event);
});

// A file write the guard could not check is held; a shell command goes on, so a broken guard does not also stop the
// commands the person would use to see why.
test('the write guard blocks file writes when it cannot run, and never shell commands', () => {
  const groups = hooks.PreToolUse.filter((g) => g.hooks.some((h) => /write-guard\.mjs/.test(h.command)));
  assert.deepEqual(groups.map((g) => g.matcher), ['Edit|Write|MultiEdit|NotebookEdit', 'Bash|PowerShell']);
  const [writes, shell] = groups.map((g) => g.hooks.find((h) => /write-guard\.mjs/.test(h.command)));
  assert.equal(writes.onFailure, 'block');
  assert.ok(!('onFailure' in shell), 'no onFailure on the Bash entry');
  assert.equal(writes.command, shell.command);
  assert.deepEqual([writes.timeout, shell.timeout], [30, 30]);
});

test('the manifest states the lowest Claude Code version', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.match(manifest.engines?.['claude-code'] || '', /^>=\d+\.\d+\.\d+$/);
});
