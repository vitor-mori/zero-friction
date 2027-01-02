import test from 'node:test';
import assert from 'node:assert/strict';
import { tmp, write } from './helpers.mjs';
import { nxExec, warmNxGraph } from '../../scripts/lib/worktrees.mjs';

test('nxExec runs the workspace\'s Nx through its package manager, and only when Nx is installed', () => {
  const wt = tmp();
  assert.equal(nxExec(wt), '', 'not an Nx workspace');
  write(wt, 'nx.json', '{}');
  write(wt, 'pnpm-lock.yaml', '');
  assert.equal(nxExec(wt), '', 'no node_modules/.bin/nx: never a download');
  write(wt, 'node_modules/.bin/nx', '');
  assert.equal(nxExec(wt), 'pnpm exec nx');
});

test('warmNxGraph runs nx show projects with a bounded time and only notes a failure', () => {
  const wt = tmp();
  write(wt, 'nx.json', '{}');
  write(wt, 'package-lock.json', '{}');
  write(wt, 'node_modules/.bin/nx', '');
  const calls = [];
  const ok = warmNxGraph(wt, { timeoutMs: 5000, run: (cmd, cwd, t) => { calls.push([cmd, cwd, t]); return { ok: true, code: 0, output: 'design\ncode\n' }; } });
  assert.deepEqual(calls, [['npx --no-install nx show projects', wt, 5000]]);
  assert.deepEqual(ok, { ran: true, ok: true, projects: 2, note: '' });
  const slow = warmNxGraph(wt, { timeoutMs: 5000, run: () => ({ ok: false, code: 1, signal: 'SIGTERM', output: '' }) });
  assert.equal(slow.ok, false);
  assert.match(slow.note, /stopped after 5s.*module boundaries/);
  assert.deepEqual(warmNxGraph(tmp()), { ran: false, reason: 'not an Nx workspace' });
});
