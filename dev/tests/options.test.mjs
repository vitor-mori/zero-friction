import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { repo, write, run } from './helpers.mjs';
import { exportOptions, optionsSet } from '../../scripts/lib/plugin-options.mjs';
import { guide } from '../../scripts/setup/token-guide.mjs';

const clean = { ZF_GIT_HOST_TOKEN: '', ZF_TRACKER_TOKEN: '', ZF_API_USER: '', CLAUDE_PLUGIN_OPTION_GIT_HOST_TOKEN: '', CLAUDE_PLUGIN_OPTION_TRACKER_TOKEN: '', CLAUDE_PLUGIN_OPTION_API_USER: '' };
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zf-env-')), 'env.sh');

test('exportOptions writes the options set to the env file under ZF_ names and skips unsafe values', () => {
  const file = tmpFile();
  const r = exportOptions({ CLAUDE_PLUGIN_OPTION_GIT_HOST_TOKEN: 'ghp_abc', CLAUDE_PLUGIN_OPTION_TRACKER_TOKEN: "it's", CLAUDE_PLUGIN_OPTION_API_USER: ' ' }, file);
  assert.deepEqual(r, { exported: ['git_host_token'], skipped: ['tracker_token'] });
  assert.equal(fs.readFileSync(file, 'utf8'), "export ZF_GIT_HOST_TOKEN='ghp_abc'\n");
});

test('exportOptions without an env file writes nothing and reports nothing exported', () => {
  assert.deepEqual(exportOptions({ CLAUDE_PLUGIN_OPTION_GIT_HOST_TOKEN: 'x' }, undefined), { exported: [], skipped: [] });
});

test('optionsSet sees an option through its ZF_ name or the hook name', () => {
  assert.deepEqual(optionsSet({ ZF_TRACKER_TOKEN: 't', CLAUDE_PLUGIN_OPTION_API_USER: 'a@b.c' }), { git_host_token: false, tracker_token: true, api_user: true });
});

test('token-guide: a logged-in CLI or an MCP server needs no token; REST does', () => {
  const none = { git_host_token: false, tracker_token: false, api_user: false };
  const [host, tracker] = guide({ gitHost: { kind: 'github', connection: 'gh CLI' }, tracker: { kind: 'jira', connection: 'atlassian-mcp' } }, none);
  assert.equal(host.needed, false);
  assert.match(host.why, /gh auth login/);
  assert.equal(tracker.needed, false);
  const [bb, jira] = guide({ gitHost: { kind: 'bitbucket', connection: 'rest' }, tracker: { kind: 'jira', connection: 'REST API' } }, none);
  assert.equal(bb.needed, true);
  assert.equal(bb.userOption, 'api_user');
  assert.ok(bb.permissions.some((p) => /pullrequest/.test(p)));
  assert.equal(jira.option, 'tracker_token');
});

test('token-guide: GitHub as host and tracker shares the git host token', () => {
  const [, tracker] = guide({ gitHost: { kind: 'github', connection: 'rest' }, tracker: { kind: 'github', connection: 'rest' } }, { git_host_token: true, tracker_token: false, api_user: false });
  assert.equal(tracker.option, 'git_host_token');
  assert.equal(tracker.set, true);
});

test('token-guide CLI exits 1 while a needed value is missing, 0 when set, 2 without config, and never prints a value', () => {
  const root = repo();
  const args = ['--git-host', 'bitbucket', '--git-connection', 'rest', '--tracker', 'jira', '--tracker-connection', 'atlassian-mcp'];
  const miss = run('setup/token-guide.mjs', { cwd: root, args, env: clean });
  assert.equal(miss.code, 1);
  assert.match(miss.stdout, /NOT SET/);
  assert.match(miss.stdout, /\/plugin configure/);
  const ok = run('setup/token-guide.mjs', { cwd: root, args, env: { ...clean, ZF_GIT_HOST_TOKEN: 'secret-value-123', ZF_API_USER: 'me@acme.dev' } });
  assert.equal(ok.code, 0, ok.stdout);
  assert.doesNotMatch(ok.stdout, /secret-value-123|me@acme\.dev/);
  assert.equal(run('setup/token-guide.mjs', { cwd: root, env: clean }).code, 2);
  write(root, '.zero-friction/config.json', JSON.stringify({ gitHost: { kind: 'github', connection: 'gh CLI' }, tracker: { kind: 'github', connection: 'gh CLI' } }));
  assert.equal(run('setup/token-guide.mjs', { cwd: root, env: clean }).code, 0);
});

test('session-start exports the options to the env file and names them without values', () => {
  const root = repo();
  const file = tmpFile();
  const r = run('hooks/session-start.mjs', { input: { cwd: root }, env: { ...clean, CLAUDE_ENV_FILE: file, CLAUDE_PLUGIN_OPTION_GIT_HOST_TOKEN: 'tok-xyz-789' } });
  assert.equal(r.code, 0, r.stderr);
  const ctx = r.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /ZF_GIT_HOST_TOKEN/);
  assert.doesNotMatch(r.stdout, /tok-xyz-789/);
  assert.match(fs.readFileSync(file, 'utf8'), /^export ZF_GIT_HOST_TOKEN='tok-xyz-789'$/m);
});
