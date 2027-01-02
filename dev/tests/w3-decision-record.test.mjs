// The decision record of records.mjs reads package.json's dependency blocks, not every "x": "1.2.3" line: a release
// bump (version) asks for nothing, a dependency added, removed or moved still does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { repo, write, run, git } from './helpers.mjs';
import { dependencyChanges, versionBumpOnly } from '../../scripts/delivery/records/decision-record.mjs';

const CFG = { gitHost: { baseBranch: 'main', kind: 'none', mode: 'branch-only' }, paths: { specs: 'docs/specs', decisions: 'docs/adr' }, commands: { affectedChecks: [] } };
const PKG = (version, deps = { tslib: '^2.8.0' }, extra = {}) => `${JSON.stringify({ name: 'ws', version, packageManager: 'pnpm@10.0.0', ...extra, devDependencies: deps }, null, 2)}\n`;

function workspace() {
  const root = repo(CFG);
  write(root, 'package.json', PKG('0.58.0'));
  write(root, 'docs/adr/0001-tokens.md', '# Tokens\n');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'ws');
  git(root, 'checkout', '-q', '-b', 'DEV-2');
  return root;
}
const decision = (root) => JSON.parse(run('delivery/records.mjs', { cwd: root, args: ['--json'] }).stdout).items.filter((i) => i.kind === 'decision record');

test('a version bump in package.json asks for no decision record', () => {
  const root = workspace();
  write(root, 'package.json', PKG('0.58.1'));
  assert.deepEqual(dependencyChanges(root, 'main'), []);
  assert.ok(versionBumpOnly(root, 'main'));
  assert.deepEqual(decision(root), []);
});

test('a bump with a packageManager or engines change lists no dependency; the file is still a workspace file to check', () => {
  const root = workspace();
  write(root, 'package.json', PKG('0.59.0', { tslib: '^2.8.0' }, { packageManager: 'pnpm@10.1.0', engines: { node: '22.1.0' } }));
  assert.deepEqual(dependencyChanges(root, 'main'), []);
  assert.ok(!versionBumpOnly(root, 'main'));
  assert.deepEqual(decision(root).map((i) => i.status), ['check']);
});

test('a dependency added, removed or moved to another version still asks for the record', () => {
  const root = workspace();
  write(root, 'package.json', PKG('0.58.1', { tslib: '^2.9.0', oxlint: '1.2.0' }));
  assert.deepEqual(dependencyChanges(root, 'main'), ['oxlint', 'tslib']);
  const d = decision(root);
  assert.equal(d[0].status, 'missing');
  assert.match(d[0].why, /oxlint/);
  assert.match(d[0].why, /adds oxlint, tslib: /, 'no version or packageManager among them');
});

test('a package.json that does not parse falls back to its lines, skipping version and name', () => {
  const root = workspace();
  write(root, 'package.json', '{\n  "version": "0.58.1",\n  "devDependencies": {\n    "oxlint": "1.2.0",\n  }\n');
  assert.equal(dependencyChanges(root, 'main'), null);
  const d = decision(root);
  assert.match(d[0].why, /adds oxlint, tslib: /, 'the removed lines are read too; "version" is not a dependency');
});
