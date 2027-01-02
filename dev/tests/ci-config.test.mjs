import test from 'node:test';
import assert from 'node:assert/strict';
import { repo, write, git, run } from './helpers.mjs';
import { ciConfig } from '../../scripts/checks/ci-config.mjs';
import { yamlTree, child } from '../../scripts/checks/ci-config/yaml-lines.mjs';
import { triggers } from '../../scripts/checks/ci-config/github.mjs';

test('yaml-lines skips block scalars and reads inline and block triggers', () => {
  const t = yamlTree('on:\n  push:\n    branches: [main]\njobs:\n  a:\n    steps:\n      - run: |\n          concurrency: no\n');
  assert.equal(child(child(t, 'jobs'), 'a').children.length, 1);
  assert.deepEqual(Object.keys(triggers(yamlTree('on: [push, pull_request]\n'))), ['push', 'pull_request']);
  assert.equal(triggers(yamlTree('on:\n  push:\n    branches: [main]\n  pull_request:\n')).push.filtered, true);
  assert.equal(triggers(yamlTree('on:\n  push:\n    paths: ["src/**"]\n')).push.filtered, false, 'a paths filter still runs on every branch');
  assert.equal(triggers(yamlTree('on: { push: { branches: [main] }, pull_request: {} }\n')).push.filtered, true);
});

test('ci-config finds double runs, missing concurrency, tracked outputs and Nx inputs that miss root configs', () => {
  const root = repo();
  write(root, '.github/workflows/ci.yml', 'name: CI\non:\n  push:\n  pull_request:\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pnpm test\n');
  write(root, '.github/workflows/release.yml', 'on:\n  push:\n    branches: [main]\nconcurrency:\n  group: release\njobs:\n  r:\n    runs-on: ubuntu-latest\n');
  write(root, '.github/workflows/nightly.yml', 'on:\n  schedule:\n    - cron: "0 3 * * *"\njobs:\n  n:\n    runs-on: ubuntu-latest\n');
  write(root, 'bitbucket-pipelines.yml', 'pipelines:\n  default:\n    - step:\n        script:\n          - npm test\n  pull-requests:\n    "**":\n      - step:\n          script:\n            - npm test\n');
  write(root, 'libs/a/tsconfig.lib.tsbuildinfo', '{}');
  write(root, 'libs/a/dist/index.js', '');
  write(root, 'nx.json', JSON.stringify({ namedInputs: { default: ['{projectRoot}/**/*', 'sharedGlobals'], sharedGlobals: [] } }));
  write(root, 'tsconfig.base.json', '{}');
  write(root, '.oxlintrc.json', '{}');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'ci');
  const r = ciConfig(root);
  const by = (kind, file) => r.findings.find((f) => f.kind === kind && (!file || f.file === file));
  assert.ok(by('double runs', '.github/workflows/ci.yml'));
  assert.ok(by('double runs', 'bitbucket-pipelines.yml'));
  assert.ok(by('no concurrency', '.github/workflows/ci.yml'));
  assert.equal(by('no concurrency', '.github/workflows/release.yml'), undefined);
  assert.equal(by('no concurrency', '.github/workflows/nightly.yml'), undefined, 'a scheduled run is not superseded by a push');
  assert.match(by('tracked output', 'libs/a/tsconfig.lib.tsbuildinfo').what, /\*\.tsbuildinfo/);
  assert.ok(by('tracked output', 'libs/a/dist/index.js'));
  assert.match(by('nx inputs').what, /sharedGlobals is empty and no input names tsconfig\.base\.json:/);
  assert.ok(!r.findings.some((f) => f.kind === 'nx inputs' && /oxlintrc/.test(f.what)), 'a lint config never goes to sharedGlobals');
  const cli = run('checks/ci-config.mjs', { cwd: root });
  assert.equal(cli.code, 1);
  assert.match(cli.stdout, /^\.github\/workflows\/ci\.yml: runs on push to every branch .*\. Fix: limit push/m);
  assert.equal(run('checks/ci-config.mjs', { cwd: root, args: ['--json'] }).json.findings.length, r.findings.length);
});

test('ci-config is quiet on a clean setup', () => {
  const root = repo();
  write(root, '.github/workflows/ci.yml', 'on:\n  push:\n    branches: [main]\n  pull_request:\nconcurrency:\n  group: ${{ github.workflow }}-${{ github.ref }}\n  cancel-in-progress: true\njobs:\n  t:\n    runs-on: ubuntu-latest\n');
  write(root, 'nx.json', JSON.stringify({ namedInputs: { sharedGlobals: ['{workspaceRoot}/tsconfig.base.json'] } }));
  write(root, 'tsconfig.base.json', '{}');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'ci');
  const cli = run('checks/ci-config.mjs', { cwd: root });
  assert.equal(cli.code, 0, cli.stdout);
  assert.match(cli.stdout, /nothing found/);
});

test('ci-config leaves tag-only workflows, test fixtures, formatter configs and inferred lint inputs alone', () => {
  const root = repo();
  write(root, '.github/workflows/release.yml', 'on:\n  push:\n    tags: [\'v*\']\njobs:\n  r:\n    runs-on: ubuntu-latest\n');
  write(root, 'dev/evals/fixtures/ui/storybook-static/index.json', '{}');
  write(root, 'nx.json', JSON.stringify({ plugins: [{ plugin: '@nx/oxlint' }], targetDefaults: { lint: { cache: true } }, namedInputs: { sharedGlobals: ['{workspaceRoot}/tsconfig.base.json'] } }));
  write(root, 'tsconfig.base.json', '{}');
  write(root, '.oxlintrc.json', '{}');
  write(root, '.oxfmtrc.json', '{}');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'ci');
  assert.deepEqual(ciConfig(root).findings, []);
  // Without an inferring plugin, a lint config the lint target does not name goes to targetDefaults.lint.inputs.
  write(root, 'nx.json', JSON.stringify({ targetDefaults: { lint: { cache: true } }, namedInputs: { sharedGlobals: ['{workspaceRoot}/tsconfig.base.json'] } }));
  const lint = ciConfig(root).findings.find((f) => f.kind === 'nx inputs');
  assert.match(lint.fix, /targetDefaults\.lint\.inputs/);
});
