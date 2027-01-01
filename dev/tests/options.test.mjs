import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { repo, write, run } from './helpers.mjs';
import { exportOptions, optionsSet, withCredentials, withoutCredentials, restOptions } from '../../scripts/lib/plugin-options.mjs';
import { guide } from '../../scripts/setup/token-guide.mjs';

const clean = { ZF_GIT_HOST_TOKEN: '', ZF_TRACKER_TOKEN: '', ZF_API_USER: '', CLAUDE_PLUGIN_OPTION_GIT_HOST_TOKEN: '', CLAUDE_PLUGIN_OPTION_TRACKER_TOKEN: '', CLAUDE_PLUGIN_OPTION_API_USER: '' };
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zf-env-')), 'env.sh');

const REST = { gitHost: { kind: 'github', connection: 'REST API' }, tracker: { kind: 'jira', connection: 'atlassian-mcp' } };

test('exportOptions puts in the environment only the options of a REST connection, and keeps all of them in a file only the owner reads', () => {
  const file = tmpFile();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-pd-'));
  const opts = { CLAUDE_PLUGIN_OPTION_GIT_HOST_TOKEN: 'ghp_abc', CLAUDE_PLUGIN_OPTION_TRACKER_TOKEN: 'trk', CLAUDE_PLUGIN_OPTION_API_USER: ' ' };
  const r = exportOptions(opts, file, { config: REST, dataDir: data });
  assert.deepEqual(r, { exported: ['git_host_token'], stored: ['git_host_token', 'tracker_token'], skipped: [] });
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^export ZF_GIT_HOST_TOKEN='ghp_abc'$/m);
  assert.doesNotMatch(text, /trk/, 'the MCP connection\'s token stays out of the environment');
  assert.match(text, new RegExp(`^export ZF_OPTIONS_FILE='${path.join(data, 'options.json').replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}'$`, 'm'));
  const stored = path.join(data, 'options.json');
  if (process.platform !== 'win32') assert.equal(fs.statSync(stored).mode & 0o777, 0o600);
  assert.deepEqual(withCredentials({ ZF_OPTIONS_FILE: stored }), { ZF_OPTIONS_FILE: stored, ZF_GIT_HOST_TOKEN: 'ghp_abc', ZF_TRACKER_TOKEN: 'trk' });
  assert.deepEqual(optionsSet({ ZF_OPTIONS_FILE: stored }), { git_host_token: true, tracker_token: true, api_user: false });
  // A project not set up: nothing in the environment, the file still there for the scripts.
  const bare = tmpFile();
  assert.deepEqual(exportOptions(opts, bare, { config: null, dataDir: data }).exported, []);
  assert.doesNotMatch(fs.readFileSync(bare, 'utf8'), /ghp_abc/);
  // A value with a quote never reaches the env file.
  const q = tmpFile();
  assert.deepEqual(exportOptions({ CLAUDE_PLUGIN_OPTION_GIT_HOST_TOKEN: "it's" }, q, { config: REST, dataDir: data }).skipped, ['git_host_token']);
  assert.deepEqual(restOptions({ gitHost: { kind: 'bitbucket', connection: 'rest' }, tracker: { kind: 'jira', connection: 'REST API' } }), new Set(['git_host_token', 'tracker_token', 'api_user']));
  assert.deepEqual(restOptions({ gitHost: { kind: 'github', connection: 'rest' }, tracker: { kind: 'github', connection: 'rest' } }), new Set(['git_host_token']));
});

test('the commands the plugin runs never get the tokens', async () => {
  const { sh } = await import('../../scripts/lib/run.mjs');
  assert.deepEqual(withoutCredentials({ A: '1', ZF_GIT_HOST_TOKEN: 't', ZF_API_USER: 'u' }), { A: '1' });
  const before = process.env.ZF_GIT_HOST_TOKEN;
  process.env.ZF_GIT_HOST_TOKEN = 'leak-me';
  try { assert.doesNotMatch(sh('node -e "console.log(process.env.ZF_GIT_HOST_TOKEN || \'none\')"', process.cwd()).output, /leak-me/); }
  finally { if (before === undefined) delete process.env.ZF_GIT_HOST_TOKEN; else process.env.ZF_GIT_HOST_TOKEN = before; }
});

test('exportOptions without an env file writes nothing and reports nothing exported', () => {
  assert.deepEqual(exportOptions({ CLAUDE_PLUGIN_OPTION_GIT_HOST_TOKEN: 'x' }, undefined, { config: REST, dataDir: '' }), { exported: [], stored: [], skipped: [] });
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
  const root = repo({ gitHost: { kind: 'github', connection: 'rest' } });
  const file = tmpFile();
  const r = run('hooks/session-start.mjs', { input: { cwd: root }, env: { ...clean, CLAUDE_ENV_FILE: file, CLAUDE_PLUGIN_OPTION_GIT_HOST_TOKEN: 'tok-xyz-789' } });
  assert.equal(r.code, 0, r.stderr);
  const ctx = r.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /ZF_GIT_HOST_TOKEN/);
  assert.doesNotMatch(r.stdout, /tok-xyz-789/);
  assert.match(fs.readFileSync(file, 'utf8'), /^export ZF_GIT_HOST_TOKEN='tok-xyz-789'$/m);
});

test('session-start keeps the tokens of a project with no REST connection out of the environment', () => {
  const root = repo({ gitHost: { kind: 'github', connection: 'gh CLI' } });
  const file = tmpFile();
  const r = run('hooks/session-start.mjs', { input: { cwd: root }, env: { ...clean, CLAUDE_ENV_FILE: file, CLAUDE_PLUGIN_OPTION_GIT_HOST_TOKEN: 'tok-xyz-789' } });
  assert.equal(r.code, 0, r.stderr);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /tok-xyz-789/);
  assert.match(fs.readFileSync(file, 'utf8'), /^export ZF_OPTIONS_FILE=/m);
  assert.match(r.json.hookSpecificOutput.additionalContext, /kept for the plugin's REST scripts only/);
});
