import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmp, write, git, repo, run } from './helpers.mjs';
import { planSync } from '../../scripts/setup/plugin-sync.mjs';
import { pluginsRoot } from '../../scripts/lib/plugin-scope.mjs';
import { versionLine } from '../../hooks/exit-gate/notes/plugin-version.mjs';

const ID = 'zero-friction@zero-friction';

// A repository with one worktree, a Claude Code config folder with two copies of the plugin on disk, and a fake
// `claude` on PATH that logs its arguments and folder and changes nothing (as `update` does when the marketplace has
// nothing newer).
function setup({ main = '0.47.0', wt = '0.44.0' } = {}) {
  const root = repo();
  const w = path.join(tmp('zf-wts-'), 'ACME-100');
  git(root, 'worktree', 'add', '-q', w, '-b', 'ACME-100');
  const conf = tmp('zf-conf-');
  const cache = path.join(conf, 'plugins', 'cache', 'zero-friction', 'zero-friction');
  const copy = (v) => { const p = path.join(cache, v); fs.mkdirSync(p, { recursive: true }); return p; };
  const gone = path.join(path.dirname(w), 'old-one');
  const file = write(conf, 'plugins/installed_plugins.json', JSON.stringify({ version: 2, plugins: {
    [ID]: [
      { scope: 'local', projectPath: root, installPath: copy(main), version: main, gitCommitSha: `sha-${main}`, installedAt: 'a', lastUpdated: 'a' },
      { scope: 'local', projectPath: w, installPath: copy(wt), version: wt, gitCommitSha: `sha-${wt}`, installedAt: 'b', lastUpdated: 'b' },
      { scope: 'local', projectPath: '/some/other/repo', installPath: copy('0.30.0'), version: '0.30.0' },
    ],
    'context-mode@context-mode': [{ scope: 'local', projectPath: w, installPath: copy('1.0.0'), version: '1.0.0' }],
  } }, null, 2));
  const bin = tmp('zf-bin-'); const log = path.join(bin, 'calls.log');
  write(bin, 'claude', `#!/usr/bin/env node\nrequire('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }) + '\\n');\nconsole.log('zero-friction is already at the latest version.');\n`);
  fs.chmodSync(path.join(bin, 'claude'), 0o755);
  const env = { CLAUDE_CONFIG_DIR: conf, CLAUDE_CODE_PLUGIN_CACHE_DIR: '', PATH: [bin, process.env.PATH].join(path.delimiter) };
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8')).plugins;
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { root, w, conf, cache, file, env, read, calls, gone };
}

test('plugin-sync: the plugin folder follows CLAUDE_CONFIG_DIR, as Claude Code writes it', () => {
  assert.equal(pluginsRoot({ CLAUDE_CONFIG_DIR: '/c' }), path.resolve('/c/plugins'));
  assert.equal(pluginsRoot({ CLAUDE_CONFIG_DIR: '/c', CLAUDE_CODE_PLUGIN_CACHE_DIR: '/p' }), '/p');
});

test('plugin-sync: the plan names the worktree left behind and leaves other repositories and plugins alone', () => {
  const s = setup();
  const plan = planSync(JSON.parse(fs.readFileSync(s.file, 'utf8')), { name: 'zero-friction', main: s.root, wts: [s.w], dirs: [path.dirname(s.w)] });
  assert.deepEqual(plan.rows.map((r) => [r.checkout, r.version, r.action, r.to]), [['main', '0.47.0', 'ok', ''], ['ACME-100', '0.44.0', 'point', '0.47.0']]);
  assert.equal(plan.targets[ID].version, '0.47.0');
  // A record whose copy is gone is never the target, and it is pointed at a copy that is on disk.
  const behind = planSync({ plugins: { [ID]: [{ scope: 'local', projectPath: s.root, installPath: path.join(s.cache, '0.47.0'), version: '0.47.0' }, { scope: 'local', projectPath: s.w, installPath: '/nowhere', version: '9.0.0' }] } }, { name: 'zero-friction', main: s.root, wts: [s.w] });
  assert.deepEqual(behind.rows.map((r) => r.action), ['ok', 'point']);
});

test('plugin-sync: dry run lists, --apply points the worktree at the newest copy after a backup', () => {
  const s = setup();
  const dry = run('setup/plugin-sync.mjs', { cwd: s.w, env: s.env });
  // The main checkout has the newest: the worktree's record is not loaded and the session start aligns it.
  assert.equal(dry.code, 0, dry.stderr);
  assert.match(dry.stdout, /ACME-100  0\.44\.0  -> 0\.47\.0 \(aligned at next session start; not loaded, --apply does it now\)/);
  assert.match(dry.stdout, /catch up at their next session start/);
  assert.equal(s.read()[ID].find((r) => r.projectPath === s.w).version, '0.44.0', 'the dry run changes nothing');
  const r = run('setup/plugin-sync.mjs', { args: ['--apply', '--json'], cwd: s.w, env: s.env });
  assert.equal(r.code, 0, r.stderr);
  const rec = s.read()[ID].find((x) => x.projectPath === s.w);
  assert.equal(rec.version, '0.47.0'); assert.equal(rec.installPath, path.join(s.cache, '0.47.0')); assert.equal(rec.gitCommitSha, 'sha-0.47.0');
  assert.equal(rec.installedAt, 'b', 'the worktree keeps its own install time');
  assert.equal(s.read()[ID].find((x) => x.projectPath === '/some/other/repo').version, '0.30.0', 'another repository is not touched');
  assert.equal(s.read()['context-mode@context-mode'][0].version, '1.0.0', 'another plugin is not touched');
  assert.deepEqual(s.calls(), [], 'nothing for the CLI when the main checkout is the newest');
  assert.ok(fs.existsSync(`${s.file}.zf-backup`));
  assert.equal(run('setup/plugin-sync.mjs', { cwd: s.root, env: s.env }).code, 0, 'in step');
});

test('plugin-sync: a main checkout behind a worktree runs the CLI update there, then the record when the CLI leaves it', () => {
  const s = setup({ main: '0.44.0', wt: '0.47.0' });
  const r = run('setup/plugin-sync.mjs', { args: ['--apply'], cwd: s.w, env: s.env });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(s.calls(), [{ args: ['plugin', 'update', ID, '--scope', 'local'], cwd: s.root }]);
  assert.match(r.stdout, /0\.44\.0 -> 0\.47\.0/);
  assert.equal(s.read()[ID].find((x) => x.projectPath === s.root).version, '0.47.0');
});

test('plugin-sync: --prune drops records of gone worktree folders, only with the flag', () => {
  const s = setup();
  const data = JSON.parse(fs.readFileSync(s.file, 'utf8'));
  data.plugins[ID].push({ scope: 'local', projectPath: s.gone, installPath: path.join(s.cache, '0.44.0'), version: '0.44.0' });
  fs.writeFileSync(s.file, JSON.stringify(data));
  write(s.root, '.zero-friction/config.json', JSON.stringify({ worktree: { dir: path.dirname(s.w) } }));
  const kept = run('setup/plugin-sync.mjs', { args: ['--apply'], cwd: s.root, env: s.env });
  assert.match(kept.stdout, /folder gone  kept \(--prune drops it\)/);
  assert.ok(s.read()[ID].some((x) => x.projectPath === s.gone));
  const pruned = run('setup/plugin-sync.mjs', { args: ['--apply', '--prune'], cwd: s.root, env: s.env });
  assert.equal(pruned.code, 0, pruned.stderr);
  assert.ok(!s.read()[ID].some((x) => x.projectPath === s.gone));
});

test('plugin-sync: outside git or with no record file it says so (exit 2)', () => {
  const s = setup();
  assert.equal(run('setup/plugin-sync.mjs', { cwd: tmp('zf-nogit-'), env: s.env }).code, 2);
  assert.equal(run('setup/plugin-sync.mjs', { cwd: s.root, env: { ...s.env, CLAUDE_CONFIG_DIR: tmp('zf-empty-') } }).code, 2);
});

test('plugin version note: a restart that would load an older record names plugin-sync; nothing newer reads no git', () => {
  const root = tmp(); const wt = tmp();
  let listed = 0;
  const worktrees = () => { listed++; return [wt]; };
  const installed = { plugins: { [ID]: [{ scope: 'local', projectPath: root, version: '0.47.0' }, { scope: 'local', projectPath: wt, version: '0.48.0' }] } };
  assert.equal(versionLine({ input: { session_id: `ps-${Date.now()}-a` }, root }, { installed, loaded: '0.48.0', worktrees }), '');
  assert.equal(listed, 0, 'no record newer than the loaded version: git is not asked for the worktrees');
  const line = versionLine({ input: { session_id: `ps-${Date.now()}-b` }, root }, { installed, loaded: '0.47.0', worktrees });
  assert.match(line, /0\.48\.0 installed for another checkout of this repository, but a restart here loads 0\.47\.0: run `node ".*plugin-sync\.mjs" --apply`/);
  // The main checkout already has the newest: a restart is enough.
  const ahead = { plugins: { [ID]: [{ scope: 'local', projectPath: root, version: '0.48.0' }, { scope: 'local', projectPath: wt, version: '0.44.0' }] } };
  assert.match(versionLine({ input: { session_id: `ps-${Date.now()}-c` }, root }, { installed: ahead, loaded: '0.47.0', worktrees }), /0\.48\.0 installed: restart the session/);
});
