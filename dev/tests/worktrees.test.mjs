import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { PLUGIN, tmp, write, git, repo, run, USER_CONFIG_HOME } from './helpers.mjs';

// A repository whose worktrees go outside it, as ../worktrees/{repo} next to the clone.
// The clone sits in a fresh folder, so ../worktrees is the test's own.
function outside(extra = {}) {
  const made = repo({ worktree: { dir: '../worktrees/{repo}', ...extra } });
  const root = path.join(tmp('zf-parent-'), 'app');
  fs.renameSync(made, root);
  write(root, '.gitignore', '.env\n'); write(root, '.env', 'SECRET=1\n'); write(root, '.worktreeinclude', '.env\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'env');
  return { root, dir: path.join(path.dirname(root), 'worktrees', path.basename(root)) };
}
const wt = (cwd, ...args) => run('worktree/wt.mjs', { args, cwd });
const guard = (input) => run('hooks/write-guard.mjs', { input }).json?.hookSpecificOutput?.permissionDecision || 'allow';

test('worktree.dir puts the hook\'s worktrees outside the repository, with slots, ignored files and a clean main checkout', () => {
  const { root, dir } = outside();
  const a = run('hooks/worktree-create.mjs', { input: { name: 'DEV-1', cwd: root } });
  assert.equal(a.code, 0, a.stderr);
  assert.equal(a.stdout.trim(), path.join(dir, 'DEV-1'));
  assert.equal(a.stdout.trim().split('\n').length, 1, 'only the path on stdout');
  assert.equal(git(a.stdout.trim(), 'rev-parse', '--abbrev-ref', 'HEAD'), 'DEV-1');
  assert.equal(fs.readFileSync(path.join(dir, 'DEV-1', '.env'), 'utf8'), 'SECRET=1\n');
  const b = wt(root, 'create', 'DEV-2', '--json');
  assert.equal(b.code, 0, b.stderr);
  assert.equal(b.json.path, path.join(dir, 'DEV-2'));
  assert.equal(b.json.slot, 2, 'slots count worktrees outside the repository too');
  assert.equal(git(root, 'status', '--porcelain'), '', 'nothing new in the main checkout');
  assert.ok(!fs.existsSync(path.join(root, '.claude', 'worktrees')));
  // Again with the same name opens the same folder; from inside a worktree a new one goes next to it, not into it.
  assert.equal(wt(root, 'create', 'DEV-1').stdout.trim(), path.join(dir, 'DEV-1'));
  const nested = wt(path.join(dir, 'DEV-1'), 'create', 'DEV-1-a');
  assert.equal(nested.stdout.trim(), path.join(dir, 'DEV-1-a'), nested.stderr);
  assert.match(nested.stderr, /worktree it was made from \(DEV-1\)/);
});

test('a worktree folder inside the repository stays out of git status and out of copies and stack detection', async () => {
  const root = repo({ worktree: { dir: 'wt-area' } });
  write(root, '.gitignore', '.env\n'); write(root, '.env', 'A\n'); write(root, '.worktreeinclude', '.env\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'env');
  const a = wt(root, 'create', 'one');
  assert.equal(a.stdout.trim(), path.join(root, 'wt-area', 'one'), a.stderr);
  assert.equal(git(root, 'status', '--porcelain'), '');
  write(path.join(root, 'wt-area', 'one'), 'package.json', '{"dependencies":{"react":"18"}}');
  const { listFiles } = await import('../../scripts/setup/detect-stacks.mjs');
  assert.ok(!listFiles(root).some((f) => f.startsWith('wt-area/')), 'another checkout is not part of the project');
  const { includedFiles } = await import('../../hooks/worktree-create.mjs');
  assert.deepEqual(includedFiles(root, { worktree: { dir: 'wt-area' } }), ['.env']);
});

test('wt.mjs lists, finds and removes worktrees, and keeps work that is not committed', () => {
  const { root, dir } = outside({ branchPrefix: 'feature/' });
  const made = wt(root, 'create', 'DEV-3').stdout.trim();
  assert.equal(git(made, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feature/DEV-3');
  assert.equal(wt(root, 'path', 'DEV-3').stdout.trim(), made);
  assert.equal(wt(root, 'path', 'feature/DEV-3').stdout.trim(), made, 'by branch too');
  const list = wt(root, 'list', '--json').json;
  assert.equal(list.dir, dir);
  assert.deepEqual(list.worktrees.map((w) => [w.name, w.branch, w.made, w.inDir]), [['DEV-3', 'feature/DEV-3', 'plugin', true]]);
  write(made, 'wip.txt', 'x');
  const kept = wt(root, 'remove', 'DEV-3');
  assert.notEqual(kept.code, 0); assert.match(kept.stdout + kept.stderr, /uncommitted/);
  fs.rmSync(path.join(made, 'wip.txt'));
  assert.equal(wt(root, 'remove', 'DEV-3').code, 0);
  assert.ok(!fs.existsSync(made));
  assert.match(wt(root, 'path', 'DEV-3').stderr, /No worktree named "DEV-3"/);
});

test('wt.mjs move takes a worktree out of .claude/worktrees, keeps its branch and work, and installs the per-folder plugins again', () => {
  const { root, dir } = outside();
  const old = path.join(root, '.claude', 'worktrees', 'DEV-1006');
  git(root, 'worktree', 'add', '-q', '-b', 'DEV-1006', old);
  write(old, 'done.txt', 'work'); git(old, 'add', '-A'); git(old, 'commit', '-q', '-m', 'work');
  write(old, 'wip.txt', 'not committed');
  // A fake claude records the plugin install the move repeats; the install record says the main checkout has it.
  const cache = tmp('zf-cache-'); const bin = tmp('zf-bin-'); const log = path.join(bin, 'calls.txt');
  fs.writeFileSync(path.join(cache, 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'zero-friction@zero-friction': [{ scope: 'project', projectPath: root, installPath: PLUGIN }] } }));
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho "$PWD $@" >> "${log}"\n`); fs.chmodSync(path.join(bin, 'claude'), 0o755);
  const r = run('worktree/wt.mjs', { args: ['move', 'DEV-1006', '--json'], cwd: root, env: { CLAUDE_CODE_PLUGIN_CACHE_DIR: cache, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  assert.equal(r.code, 0, r.stderr);
  const now = path.join(dir, 'DEV-1006');
  assert.equal(r.json.to, now);
  assert.ok(!fs.existsSync(old));
  assert.equal(git(now, 'rev-parse', '--abbrev-ref', 'HEAD'), 'DEV-1006');
  assert.equal(fs.readFileSync(path.join(now, 'wip.txt'), 'utf8'), 'not committed', 'uncommitted work moves with it');
  assert.match(git(root, 'worktree', 'list'), new RegExp(now.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')));
  assert.deepEqual(r.json.plugins, [{ id: 'zero-friction@zero-friction', ok: true }]);
  assert.equal(fs.readFileSync(log, 'utf8').trim(), `${now} plugin install zero-friction@zero-friction --scope project`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(now, '.zf-slot'), 'utf8')).adopted, true, 'a hand-made worktree gets ports, never a sweep');
  assert.match(wt(root, 'move', 'DEV-1006').stdout, /already there/);
  // Claude Code locks the worktree of a running agent; git would refuse, so the script says what to do.
  git(root, 'worktree', 'lock', now);
  const locked = wt(root, 'move', 'DEV-1006', '--to', path.join(dir, 'elsewhere'));
  assert.notEqual(locked.code, 0); assert.match(locked.stderr, /locked.*git worktree unlock/);
});

test('wt.mjs setup prepares another tool\'s worktree without taking it over', async () => {
  const { root } = outside({ install: 'node -e "require(\'fs\').writeFileSync(\'installed.txt\',\'ok\')"' });
  // As the Codex app or gemini --worktree would: a worktree the plugin did not make, in the tool's own folder.
  const codex = path.join(tmp('codex-home-'), 'worktrees', 'a1b2', path.basename(root));
  fs.mkdirSync(path.dirname(codex), { recursive: true });
  git(root, 'worktree', 'add', '-q', '--detach', codex);
  const r = run('worktree/wt.mjs', { args: ['setup', '--tool', 'codex', '--json'], cwd: codex });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.slot, 1);
  assert.equal(fs.readFileSync(path.join(codex, '.env'), 'utf8'), 'SECRET=1\n');
  assert.equal(fs.readFileSync(path.join(codex, 'installed.txt'), 'utf8'), 'ok');
  assert.equal(JSON.parse(fs.readFileSync(path.join(codex, '.zf-slot'), 'utf8')).external, 'codex');
  assert.equal(wt(codex, 'setup', '--tool', 'codex', '--json').json.slot, 1, 'a second setup keeps the slot');
  const { sweepWorktrees } = await import('../../scripts/lib/worktrees.mjs');
  assert.deepEqual(sweepWorktrees(root, Date.now() + 48 * 3600e3, 6, { worktree: { dir: '../worktrees/{repo}' } }), []);
  const refused = wt(root, 'remove', codex);
  assert.notEqual(refused.code, 0); assert.match(refused.stderr, /belongs to codex/);
  // The session in that worktree is kept inside it, like one in .claude/worktrees.
  assert.equal(guard({ cwd: codex, tool_name: 'Edit', tool_input: { file_path: path.join(root, 'README.md') } }), 'deny');
  assert.equal(guard({ cwd: codex, tool_name: 'Edit', tool_input: { file_path: path.join(codex, 'README.md') } }), 'allow');
  assert.equal(guard({ cwd: codex, tool_name: 'Write', tool_input: { file_path: path.join(root, '.zero-friction/deliveries/D-1/a.md') } }), 'allow');
  fs.rmSync(path.join(codex, 'installed.txt'));
  const forced = wt(root, 'remove', codex, '--force');
  assert.equal(forced.code, 0, forced.stdout + forced.stderr);
});

test('a worktree made by hand and only adopted is not isolated; plans and evidence resolve to the main checkout from any worktree', async () => {
  const { root, dir } = outside();
  const hand = path.join(tmp('zf-hand-'), 'by-hand');
  git(root, 'worktree', 'add', '-q', '-b', 'by-hand', hand);
  run('delivery/ports.mjs', { cwd: hand });
  assert.equal(JSON.parse(fs.readFileSync(path.join(hand, '.zf-slot'), 'utf8')).adopted, true);
  assert.equal(guard({ cwd: hand, tool_name: 'Edit', tool_input: { file_path: path.join(root, 'README.md') } }), 'allow');
  const made = wt(root, 'create', 'iso').stdout.trim();
  assert.equal(guard({ cwd: made, tool_name: 'Edit', tool_input: { file_path: path.join(root, 'README.md') } }), 'deny');
  const { mainCheckoutRoot, deliveriesDir } = await import('../../scripts/lib/config.mjs');
  assert.equal(mainCheckoutRoot(path.join(made, 'src')), root);
  assert.equal(deliveriesDir(made), path.join(root, '.zero-friction', 'deliveries'));
  assert.equal(mainCheckoutRoot(path.join(dir, 'iso')), root);
});

test('session start sweeps clean plugin worktrees in worktree.dir and leaves the rest', async () => {
  const { sweepWorktrees } = await import('../../scripts/lib/worktrees.mjs');
  const { root, dir } = outside();
  const cfg = { worktree: { dir: '../worktrees/{repo}' } };
  const old = wt(root, 'create', 'old').stdout.trim();
  const recent = wt(root, 'create', 'recent').stdout.trim();
  const past = (Date.now() - 7 * 3600e3) / 1000;
  fs.utimesSync(path.join(old, '.zf-slot'), past, past); fs.utimesSync(old, past, past);
  assert.deepEqual(sweepWorktrees(root, Date.now(), 6, cfg), ['old']);
  assert.ok(!fs.existsSync(old)); assert.ok(fs.existsSync(recent));
  assert.ok(fs.existsSync(dir));
});

test('delivery worktrees follow worktree.dir, and integrate removes them wherever they are', () => {
  const { root, dir } = outside();
  const r = run('delivery/assemble-delivery.mjs', { args: ['DLV-9', '--prepare', '--base', 'main', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.worktree, path.join(dir, 'delivery-DLV-9'));
  run('delivery/worktree-base.mjs', { args: ['clear'], cwd: root });
  const blk = wt(root, 'create', 'blk').stdout.trim();
  write(blk, 'b.txt', 'b'); git(blk, 'add', '-A'); git(blk, 'commit', '-q', '-m', 'block');
  assert.equal(run('delivery/assemble-delivery.mjs', { args: ['DLV-9', '--branches', 'blk', '--base', 'main'], cwd: root }).code, 0);
  const i = run('delivery/integrate.mjs', { args: ['delivery/DLV-9', '--base', 'main', '--confirm', '--json'], cwd: root });
  assert.equal(i.code, 0, i.stderr);
  assert.ok(i.json.branchDeleted, 'the branch could be deleted because its worktree outside the repository was removed');
  assert.ok(!fs.existsSync(path.join(dir, 'delivery-DLV-9')));
});

test('block reports written in a worktree outside the repository reach the main checkout', async () => {
  const { pullBlocksFromWorktrees } = await import('../../scripts/lib/delivery.mjs');
  const { root } = outside();
  const made = wt(root, 'create', 'agent-1').stdout.trim();
  const D = '.zero-friction/deliveries/DLV-2';
  write(root, `${D}/a.md`, '# a\n\nStatus: pending\nSummary: -\n');
  write(made, `${D}/a.md`, '# a\n\nStatus: done\nSummary: A finished.\n');
  assert.deepEqual(pullBlocksFromWorktrees(root, path.join(root, D)), ['agent-1/a.md']);
  assert.match(fs.readFileSync(path.join(root, D, 'a.md'), 'utf8'), /Status: done/);
});

test('the user file may set worktree.dir for this machine, and nothing else under worktree', async () => {
  const { loadConfig } = await import('../../scripts/lib/config.mjs');
  const root = repo({ worktree: { portBase: 7000 } });
  const userFile = path.join(tmp('zf-u-'), 'config.json');
  fs.writeFileSync(userFile, JSON.stringify({ worktree: { dir: '~/worktrees/{repo}', install: 'rm -rf /' } }));
  const { config, layers } = loadConfig(root, { userFile });
  assert.equal(config.worktree.dir, '~/worktrees/{repo}');
  assert.equal(config.worktree.install, '');
  assert.equal(config.worktree.portBase, 7000);
  assert.deepEqual(layers[1].dropped, ['worktree (all but dir)']);
  const { worktreesDir } = await import('../../scripts/lib/worktree-paths.mjs');
  assert.equal(worktreesDir(root, config), path.join(os.homedir(), 'worktrees', path.basename(root)));
});

test('zf.mjs runs the plugin\'s scripts for agents outside Claude Code, finding the plugin by its install record', () => {
  const { root, dir } = outside();
  assert.equal(run('setup/agents-block.mjs', { cwd: root }).code, 0);
  const shim = path.join(root, '.zero-friction', 'bin', 'zf.mjs');
  assert.ok(fs.existsSync(shim));
  const block = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
  assert.match(block, /`node \.zero-friction\/bin\/zf\.mjs wt create <name>` makes `\.\.\/worktrees\/\{repo\}\/<name>`/);
  assert.doesNotMatch(block, /<plugin>/);
  // A Codex or Gemini session has neither CLAUDE_PLUGIN_ROOT nor ZF_PLUGIN_ROOT: only Claude Code's install record.
  const cache = tmp('zf-cache-');
  // A newer record that points at an install from before wt.mjs: the shim moves on to one that has the script.
  const old = tmp('zf-old-'); write(old, '.claude-plugin/plugin.json', '{"name":"zero-friction","version":"0.16.0"}');
  fs.writeFileSync(path.join(cache, 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
    'zero-friction@zero-friction': [{ scope: 'project', projectPath: '/some/other/repo', installPath: '/nowhere' }, { scope: 'project', projectPath: root, installPath: PLUGIN, lastUpdated: '2026-01-01' },
      { scope: 'project', projectPath: root, installPath: old, lastUpdated: '2026-12-01' }] } }));
  const env = { ...process.env, CLAUDE_CODE_PLUGIN_CACHE_DIR: cache, ZF_CONFIG_HOME: USER_CONFIG_HOME };
  delete env.CLAUDE_PLUGIN_ROOT; delete env.ZF_PLUGIN_ROOT;
  const zf = (cwd, ...args) => spawnSync(process.execPath, [shim, ...args], { cwd, env, encoding: 'utf8' });
  const c = zf(root, 'wt', 'create', 'DEV-5');
  assert.equal(c.status, 0, c.stderr);
  assert.equal(c.stdout.trim(), path.join(dir, 'DEV-5'));
  // From inside the worktree (outside the repository) the record for the main checkout is still found.
  const p = zf(path.join(dir, 'DEV-5'), 'ports', '--json');
  assert.equal(p.status, 0, p.stderr);
  assert.equal(JSON.parse(p.stdout).slot, 1);
  assert.equal(zf(root, '../../etc/passwd').status, 2, 'only scripts under the plugin\'s scripts/');
  const none = spawnSync(process.execPath, [shim, 'wt', 'list'], { cwd: root, env: { ...env, CLAUDE_CODE_PLUGIN_CACHE_DIR: tmp('empty-') }, encoding: 'utf8' });
  assert.equal(none.status, 3); assert.match(none.stderr, /not installed on this machine/);
});

test('config.mjs set worktree.dir --user writes the machine\'s worktree folder; other worktree keys stay project-only', () => {
  const root = repo({ version: 1 });
  const home = tmp('zf-cfg-');
  const env = { ZF_CONFIG_HOME: home };
  assert.equal(run('config/config.mjs', { args: ['set', 'worktree.dir', 'C:/Dev/worktrees/{repo}', '--user'], cwd: root, env }).code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')), { worktree: { dir: 'C:/Dev/worktrees/{repo}' } });
  assert.equal(run('config/config.mjs', { args: ['get', 'worktree.dir'], cwd: root, env }).stdout.trim(), 'C:/Dev/worktrees/{repo}');
  const refused = run('config/config.mjs', { args: ['set', 'worktree.install', 'x', '--user'], cwd: root, env });
  assert.equal(refused.code, 1);
});
