// After /compact or /clear the session start ran the whole upkeep again (worktree sweep, adoption, plugin sync, stack
// skill update, commit hook install); now only the context comes back. In a cloud session without a browser the agent
// learns that browser tests run in CI. The env file and the base rules have one helper each.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp } from './helpers.mjs';
import { cloudBrowserLine } from '../../hooks/session-start.mjs';
import { appendEnvLines, readCore } from '../../scripts/lib/hookio.mjs';
import { subagentContext } from '../../hooks/subagent-start.mjs';

test('session start on compact: base rules and state, no commit hook installed, no stack skill updated', () => {
  const root = repo({ commands: { affectedChecks: [] }, commits: { convention: 'conventional' } });
  const hook = path.join(root, '.git', 'hooks', 'commit-msg');
  const compact = run('hooks/session-start.mjs', { input: { source: 'compact', cwd: root, session_id: 's-compact' }, cwd: root });
  assert.equal(compact.code, 0, compact.stderr);
  assert.ok(compact.json.hookSpecificOutput.additionalContext.startsWith(readCore().slice(0, 40)));
  assert.equal(fs.existsSync(hook), false, 'no upkeep on compact');
  const start = run('hooks/session-start.mjs', { input: { source: 'startup', cwd: root, session_id: 's-start' }, cwd: root });
  assert.equal(start.code, 0, start.stderr);
  assert.equal(fs.existsSync(hook), true, 'the startup still installs it');
});

test('cloud browser line: only in a cloud session, for a project with browser tests, when no browser is found', () => {
  const root = tmp('zf-browser-');
  write(root, 'package.json', JSON.stringify({ devDependencies: { '@vitest/browser-playwright': '^4' } }));
  const env = { CLAUDE_CODE_REMOTE: 'true' };
  assert.match(cloudBrowserLine(root, { env }), /Browser tests can't run in this cloud session .*they run in CI, so push early/);
  assert.equal(cloudBrowserLine(root, { env: {} }), '', 'a local session');
  assert.equal(cloudBrowserLine(root, { env, cached: () => true }), '', 'Playwright has a browser');
  assert.equal(cloudBrowserLine(root, { env, onPath: (b) => b === 'chromium' }), '', 'Chromium is installed');
  write(root, 'package.json', JSON.stringify({ devDependencies: { vitest: '^4' } }));
  assert.equal(cloudBrowserLine(root, { env }), '', 'no browser tests');
});

test('env file lines: once each, on a line of their own', () => {
  const file = path.join(tmp('zf-envfile-'), 'env.sh');
  fs.writeFileSync(file, 'export A=1');
  assert.deepEqual(appendEnvLines(file, ['export B=2', 'export B=2']), ['export B=2']);
  assert.deepEqual(appendEnvLines(file, ['export B=2', 'export A=1']), []);
  assert.equal(fs.readFileSync(file, 'utf8'), 'export A=1\nexport B=2\n');
  assert.deepEqual(appendEnvLines(undefined, ['export C=3']), []);
});

test('base rules: one reader for session and subagent start, with the eval switch', () => {
  assert.ok(readCore({}).length > 100);
  assert.equal(readCore({ ZF_CORE_RULES: 'off' }), '');
  assert.match(subagentContext('zero-friction:implementer', {}), /## As a subagent/);
  assert.equal(subagentContext('zero-friction:implementer', { ZF_CORE_RULES: 'off' }), '');
});
