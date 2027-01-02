// Fixes from the 2027-01-02 review of the delivery scripts: a host that never answers, comments past the first page,
// a default integration message the commit-msg hook refused, Codex's cache versions sorted as text, PATH lookups
// that missed Windows' Path, and --help that exited as a usage error.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp, PLUGIN } from './helpers.mjs';
import { readGithub, selfHealing } from '../../scripts/delivery/pr-pipeline.mjs';
import { client } from '../../scripts/delivery/bitbucket.mjs';
import { integrate, defaultMessage } from '../../scripts/delivery/integrate.mjs';
import { settingsOf } from '../../scripts/commits/commit-convention/settings.mjs';
import { hookScript } from '../../scripts/commits/git-hook.mjs';
import { which } from '../../scripts/setup/addons/bins.mjs';

test('GitHub: every page of the PR comments is read, so the newest Nx Cloud comment is found on a long PR', async () => {
  const filler = Array.from({ length: 100 }, (_, i) => ({ user: { login: `p${i}`, type: 'User' }, body: 'lgtm', updated_at: '2026-12-29T09:00:00Z' }));
  const answers = {
    'repos/o/r/commits/abc/check-runs?per_page=100': { check_runs: [] },
    'repos/o/r/commits/abc/status': { statuses: [] },
    'repos/o/r/issues/7/comments?per_page=100&page=1': filler,
    'repos/o/r/issues/7/comments?per_page=100&page=2': [{ user: { login: 'nx-cloud[bot]', type: 'Bot' }, body: 'Self-Healing CI: `npx nx-cloud apply-locally Ab12`', updated_at: '2026-12-29T10:00:00Z' }],
  };
  const r = await readGithub({ repo: 'o/r', commit: 'abc', pr: '7', gh: async (args) => answers[args[1]] });
  assert.equal(r.comments.length, 101);
  assert.equal(selfHealing(r.comments).id, 'Ab12');
});

test('Bitbucket: a call that does not answer in time is a timeout error, not a hang', async () => {
  const bb = client({ workspace: 'w', repo: 'r' }, { ZF_API_USER: 'a', ZF_GIT_HOST_TOKEN: 't' }, (url, opts) => {
    assert.ok(opts.signal instanceof AbortSignal, 'every call has a time limit');
    return Promise.reject(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }));
  });
  await assert.rejects(bb.getPr(1), (e) => e.timeout === true && /did not answer within 30 seconds/.test(e.message));
});

test('integrate: the default message follows the convention, so the commit-msg hook lets it through', () => {
  const s = settingsOf({});
  assert.equal(defaultMessage('delivery/ACME-100', { convention: 'conventional', settings: s }), 'feat: deliver ACME-100\n\nRefs: ACME-100');
  assert.equal(defaultMessage('tidy-up', { convention: 'none', settings: s }), 'Deliver tidy-up');
  const fixed = settingsOf({ commits: { requireScope: true, scopes: 'list', scopeList: ['particles'], issueKey: 'none' } });
  assert.match(defaultMessage('delivery/DEV-1', { convention: 'conventional', settings: fixed }), /^feat\(particles\): deliver DEV-1/);
  const root = repo({ commits: { convention: 'conventional' } });
  fs.writeFileSync(path.join(root, '.git', 'hooks', 'commit-msg'), hookScript(PLUGIN), { mode: 0o755 });
  git(root, 'checkout', '-q', '-b', 'DEV-1');
  write(root, 'a.txt', 'work\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'feat: a');
  git(root, 'checkout', '-q', 'main');
  const r = integrate(root, 'DEV-1', 'main', '', true, { commits: { convention: 'conventional' } }, { current: root });
  assert.equal(r.done, true);
  assert.equal(git(root, 'log', '-1', '--format=%s', 'main'), 'feat: deliver DEV-1');
});

test('integrate: a refused commit says why, without the rebase hint meant for conflicts', () => {
  const root = repo({});
  fs.writeFileSync(path.join(root, '.git', 'hooks', 'commit-msg'), '#!/bin/sh\necho "message refused by the hook" >&2\nexit 1\n', { mode: 0o755 });
  git(root, 'checkout', '-q', '-b', 'DEV-2');
  write(root, 'b.txt', 'work\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '--no-verify', '-m', 'b');
  git(root, 'checkout', '-q', 'main');
  assert.throws(() => integrate(root, 'DEV-2', 'main', 'b', true, {}, { current: root }), (e) => /was refused/.test(e.message) && !/rebase/.test(e.message));
});

test('zf.mjs: Codex cache versions compare as numbers, 0.53.0 before 0.9.0', async () => {
  const cx = tmp('zf-cxv-');
  for (const v of ['0.9.0', '0.53.0']) {
    const copy = path.join(cx, 'plugins', 'cache', 'zero-friction', 'zero-friction', v, '.claude-plugin');
    fs.mkdirSync(copy, { recursive: true });
    fs.copyFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), path.join(copy, 'plugin.json'));
  }
  const { candidates } = await import('../../scripts/setup/templates/zf.mjs');
  assert.deepEqual(candidates({ CODEX_HOME: cx, CLAUDE_CODE_PLUGIN_CACHE_DIR: tmp('zf-none-') }, tmp('zf-cwd-')).map((d) => path.basename(d)), ['0.53.0', '0.9.0']);
});

test('which: PATH, Windows\' Path, then the extra folders', () => {
  const dir = tmp('zf-which-');
  write(dir, 'tool', '#!/bin/sh\n'); fs.chmodSync(path.join(dir, 'tool'), 0o755);
  assert.equal(which('tool', { PATH: dir }, [], 'linux'), path.join(dir, 'tool'));
  assert.equal(which('tool', { Path: dir }, [], 'linux'), path.join(dir, 'tool'));
  assert.equal(which('tool', { PATH: '' }, [dir], 'linux'), path.join(dir, 'tool'));
  assert.equal(which('tool', { PATH: '' }, [], 'linux'), null);
});

test('strip-deliveries --help prints the usage and exits 0', () => {
  const r = run('delivery/strip-deliveries.mjs', { args: ['--help'], cwd: repo({}) });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^Usage: strip-deliveries\.mjs/);
});
