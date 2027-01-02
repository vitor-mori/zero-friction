// The commit-msg hook runs commit-convention.mjs check: a config that does not parse refused every commit, and
// `git commit -v` put the diff below the scissors line into the body that was checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { repo, write, run } from './helpers.mjs';
import { checkMessage } from '../../scripts/commits/commit-convention.mjs';

test('commit check: an invalid config falls back to what the repository shows instead of refusing the commit', () => {
  const root = repo({});
  write(root, '.zero-friction/config.json', '{ "commits": ');
  const file = write(root, 'msg.txt', 'fix(select): keep the value\n');
  const ok = run('commits/commit-convention.mjs', { args: ['check', '--file', file], cwd: root });
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stderr, /going by what the repository shows/);
  const bad = write(root, 'bad.txt', 'x'.repeat(120) + '\n');
  assert.equal(run('commits/commit-convention.mjs', { args: ['check', '--file', bad], cwd: root }).code, 1, 'the check itself still runs');
});

test('commit check: the verbose diff below the scissors line is not part of the message', () => {
  const msg = ['feat: add the select', '', '# Please enter the commit message.', '# ------------------------ >8 ------------------------', '# Do not modify or remove the line above.', 'diff --git a/x.js b/x.js', '+const a = 1;', ''].join('\n');
  assert.deepEqual(checkMessage(msg, { convention: 'conventional' }), []);
});
