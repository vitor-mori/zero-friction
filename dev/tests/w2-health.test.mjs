// A playground or Storybook start without {port} made every worktree's server collide on the main checkout's port.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { repo, run, git, tmp } from './helpers.mjs';
import { withPort, urlWithPort, serverPorts, serverPortCheck } from '../../scripts/setup/server-ports.mjs';

test('server ports: the exact edit per tool, and the URL with {port}', () => {
  assert.equal(withPort('pnpm exec nx run playground:serve'), 'pnpm exec nx run playground:serve --port={port}');
  assert.equal(withPort('npx nx storybook ui'), 'npx nx storybook ui --port={port}');
  assert.equal(withPort('nx serve playground'), 'nx serve playground --port={port}');
  assert.equal(withPort('npm run storybook'), 'npm run storybook -- --port={port}');
  assert.equal(withPort('npm run dev -- --host'), 'npm run dev -- --host --port={port}');
  assert.equal(withPort('storybook dev'), 'storybook dev -p {port}');
  assert.equal(urlWithPort('http://localhost:4200/app'), 'http://localhost:{port}/app');
  assert.equal(urlWithPort('http://localhost:{port}'), '');
  assert.equal(urlWithPort('http://localhost/'), '');
});

test('server ports: a start with {port} in it or its env passes; one without is named with its field', () => {
  const items = serverPorts({ ui: {
    playgrounds: [{ name: 'app', start: 'pnpm exec nx run playground:serve', url: 'http://localhost:4200' }, { name: 'ok', start: 'nx serve ok --port={port}' }, { name: 'env', start: 'node server.js', env: { PORT: '{port}' } }],
    storybookStart: 'pnpm exec nx run design:storybook', storybookUrl: 'http://localhost:{port}',
  } });
  assert.deepEqual(items.map((x) => [x.field, x.fix, x.urlFix || '']), [
    ['ui.playgrounds[0].start', 'pnpm exec nx run playground:serve --port={port}', 'http://localhost:{port}'],
    ['ui.storybookStart', 'pnpm exec nx run design:storybook --port={port}', ''],
  ]);
  assert.deepEqual(serverPorts({ ui: { playgrounds: [{ name: 'none' }] } }), [], 'no start command is the other row');
});

test('server ports: a finding (exit 1) with linked worktrees, a note (exit 0) before the first', () => {
  const root = repo({ ui: { storybookStart: 'pnpm exec nx run design:storybook', storybookUrl: 'http://localhost:6006' } });
  const before = run('setup/server-ports.mjs', { cwd: root });
  assert.equal(before.code, 0);
  assert.match(before.stdout, /note \(no linked worktree yet/);
  git(root, 'worktree', 'add', '-q', path.join(tmp('zf-wt-'), 'a'), '-b', 'a');
  const after = run('setup/server-ports.mjs', { cwd: root });
  assert.equal(after.code, 1, after.stdout + after.stderr);
  assert.match(after.stdout, /finding \(1 linked worktree\(s\)\): storybook storybook[^\n]*`pnpm exec nx run design:storybook` → `pnpm exec nx run design:storybook --port=\{port\}`/);
  assert.equal(serverPortCheck(root, { ui: {} }).findings.length, 0);
});
