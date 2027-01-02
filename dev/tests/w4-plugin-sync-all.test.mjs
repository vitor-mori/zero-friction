import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmp, write, git, repo, run } from './helpers.mjs';
import { planSync, allContexts, syncContext } from '../../scripts/setup/plugin-sync.mjs';

const ID = 'zero-friction@zero-friction';

// Two repositories, each with one worktree: A's main checkout has the newest (its worktree catches up at the next
// session start), B's main checkout is behind its worktree. Plus a record of a gone folder and one outside git.
function setup() {
  const conf = tmp('zf-conf-');
  const cache = path.join(conf, 'plugins', 'cache', 'zero-friction', 'zero-friction');
  const copy = (v) => { const p = path.join(cache, v); fs.mkdirSync(p, { recursive: true }); return p; };
  const pair = (name) => {
    const root = repo();
    const w = path.join(tmp(`zf-wts-${name}-`), `${name}-1`);
    git(root, 'worktree', 'add', '-q', w, '-b', `${name}-1`);
    return { root, w };
  };
  const a = pair('A'); const b = pair('B');
  const plain = tmp('zf-plain-');
  const rec = (projectPath, v) => ({ scope: 'local', projectPath, installPath: copy(v), version: v, gitCommitSha: `sha-${v}`, installedAt: 'x', lastUpdated: v });
  const file = write(conf, 'plugins/installed_plugins.json', JSON.stringify({ version: 2, plugins: { [ID]: [
    rec(a.root, '0.47.0'), rec(a.w, '0.44.0'), rec(b.root, '0.44.0'), rec(b.w, '0.47.0'), rec('/gone/for/good', '0.30.0'), rec(plain, '0.40.0'),
  ] } }, null, 2));
  const bin = tmp('zf-bin-'); const log = path.join(bin, 'calls.log');
  write(bin, 'claude', `#!/usr/bin/env node\nrequire('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }) + '\\n');\nconsole.log('zero-friction is already at the latest version.');\n`);
  fs.chmodSync(path.join(bin, 'claude'), 0o755);
  const env = { CLAUDE_CONFIG_DIR: conf, CLAUDE_CODE_PLUGIN_CACHE_DIR: '', PATH: [bin, process.env.PATH].join(path.delimiter) };
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8')).plugins[ID];
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { a, b, plain, file, env, read, calls };
}

test('plugin-sync --all: one group per repository, gone and non-git records skipped', () => {
  const s = setup();
  const { contexts, skipped } = allContexts(JSON.parse(fs.readFileSync(s.file, 'utf8')), { name: 'zero-friction' });
  assert.deepEqual(contexts.map((c) => c.main), [s.a.root, s.b.root]);
  assert.deepEqual(skipped.map((x) => x.why).sort(), ['folder gone', 'not a git checkout']);
});

test('plugin-sync --all: the dry run labels the worktree the next session start aligns, and names the repository that needs --apply', () => {
  const s = setup();
  const dry = run('setup/plugin-sync.mjs', { args: ['--all'], cwd: s.plain, env: s.env });
  assert.equal(dry.code, 1, dry.stdout + dry.stderr);
  assert.match(dry.stdout, new RegExp(`# ${s.a.root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n[^#]*A-1  0\\.44\\.0  -> 0\\.47\\.0 \\(aligned at next session start`));
  assert.match(dry.stdout, /main  0\.44\.0  -> 0\.47\.0 \(claude plugin update\)/);
  assert.match(dry.stdout, /skipped \/gone\/for\/good \(folder gone\)/);
  assert.deepEqual(s.calls(), [], 'a dry run calls no CLI');
  const r = run('setup/plugin-sync.mjs', { args: ['--all', '--apply'], cwd: s.plain, env: s.env });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(s.calls().map((c) => c.cwd), [s.b.root], 'the CLI runs only in the main checkout that was behind');
  for (const p of [s.a.root, s.a.w, s.b.root, s.b.w]) assert.equal(s.read().find((x) => x.projectPath === p).version, '0.47.0', p);
  assert.equal(s.read().find((x) => x.projectPath === s.plain).version, '0.40.0', 'a record outside git is left alone');
});

test('plugin-sync: with worktree.plugins false nothing aligns the worktree at session start, so it stays out of step', () => {
  const s = setup();
  write(s.a.root, '.zero-friction/config.json', JSON.stringify({ worktree: { plugins: false } }));
  const ctx = syncContext(s.a.root);
  assert.equal(ctx.autoAlign, false);
  const plan = planSync(JSON.parse(fs.readFileSync(s.file, 'utf8')), ctx);
  assert.deepEqual(plan.rows.map((r) => [r.checkout, r.action, r.nextStart]), [['main', 'ok', false], ['A-1', 'point', false]]);
  assert.equal(run('setup/plugin-sync.mjs', { cwd: s.a.root, env: s.env }).code, 1);
});
