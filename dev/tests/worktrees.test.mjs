// Worktrees themselves: where they go, create, list, move, remove and finish, another tool's worktrees, the plugin's
// install records and trust across them, and what lands. Plans, block reports and integrate in worktrees are in
// worktree-deliveries.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { PLUGIN, tmp, write, git, repo, run, USER_CONFIG_HOME, outsideWorktrees as outside } from './helpers.mjs';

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

test('wt.mjs remove deletes a branch with no commits of its own even when it started from a branch master lacks', () => {
  const { root } = outside();
  git(root, 'checkout', '-q', '-b', 'ACME-100'); write(root, 'feature.txt', 'f'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'feature');
  git(root, 'checkout', '-q', '-');
  const a = wt(root, 'create', 'ZF-TEST', '--base', 'ACME-100').stdout.trim();
  assert.equal(git(a, 'rev-parse', 'HEAD'), git(root, 'rev-parse', 'ACME-100'));
  const gone = wt(root, 'remove', 'ZF-TEST', '--json');
  assert.equal(gone.code, 0, gone.stderr);
  assert.equal(gone.json.reason, undefined, 'nothing kept');
  assert.equal(git(root, 'branch', '--list', 'ZF-TEST'), '', 'every commit is on ACME-100, so the branch goes');
  const b = wt(root, 'create', 'ZF-OWN', '--base', 'ACME-100').stdout.trim();
  write(b, 'own.txt', 'mine'); git(b, 'add', '-A'); git(b, 'commit', '-q', '-m', 'own');
  const kept = wt(root, 'remove', 'ZF-OWN', '--json');
  assert.equal(kept.code, 0, kept.stderr);
  assert.match(kept.json.reason, /kept branch ZF-OWN: it has commits that no other branch or remote has/);
  assert.notEqual(git(root, 'branch', '--list', 'ZF-OWN'), '');
});

test('wt.mjs move takes a worktree out of .claude/worktrees, keeps its branch and work, and installs the per-folder plugins again', () => {
  const { root, dir } = outside();
  const old = path.join(root, '.claude', 'worktrees', 'ACME-100');
  git(root, 'worktree', 'add', '-q', '-b', 'ACME-100', old);
  write(old, 'done.txt', 'work'); git(old, 'add', '-A'); git(old, 'commit', '-q', '-m', 'work');
  write(old, 'wip.txt', 'not committed');
  // The main checkout's install record points at a copy on disk: the move copies the record for the new folder, at
  // the same version, with no download. A record whose copy is gone installs nothing: `claude plugin install` would
  // bring a newer version, and context-mode's shared context.db would be migrated past the main checkout's copy.
  const cache = tmp('zf-cache-'); const bin = tmp('zf-bin-'); const log = path.join(bin, 'calls.txt');
  fs.writeFileSync(path.join(cache, 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
    'zero-friction@zero-friction': [{ scope: 'project', projectPath: root, installPath: PLUGIN, version: '0.18.1', gitCommitSha: 'abc' }],
    'gone@x': [{ scope: 'project', projectPath: root, installPath: path.join(cache, 'missing'), version: '1.0.0' }],
    // What the old folder had: gone with it, so the move drops it.
    'old@x': [{ scope: 'project', projectPath: old, installPath: PLUGIN, version: '0.1.0' }] } }));
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho "$PWD $@" >> "${log}"\n`); fs.chmodSync(path.join(bin, 'claude'), 0o755);
  // Claude Code trusted the old folder; the desktop app refuses a session in a folder it does not trust.
  const conf = tmp('zf-conf-');
  fs.writeFileSync(path.join(conf, '.claude.json'), JSON.stringify({ projects: { [root]: { hasTrustDialogAccepted: true }, [old]: { hasTrustDialogAccepted: true, allowedTools: ['Bash'] } } }));
  const r = run('worktree/wt.mjs', { args: ['move', 'ACME-100', '--json'], cwd: root, env: { CLAUDE_CONFIG_DIR: conf, CLAUDE_CODE_PLUGIN_CACHE_DIR: cache, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  assert.equal(r.code, 0, r.stderr);
  const now = path.join(dir, 'ACME-100');
  assert.equal(r.json.to, now);
  assert.ok(!fs.existsSync(old));
  assert.equal(git(now, 'rev-parse', '--abbrev-ref', 'HEAD'), 'ACME-100');
  assert.equal(fs.readFileSync(path.join(now, 'wip.txt'), 'utf8'), 'not committed', 'uncommitted work moves with it');
  assert.match(git(root, 'worktree', 'list'), new RegExp(now.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')));
  assert.deepEqual(r.json.plugins, [{ id: 'zero-friction@zero-friction', ok: true }, { id: 'gone@x', ok: false }]);
  assert.match(r.stderr, /gone@x.*main checkout's copy of it is gone/);
  assert.equal(r.json.trust, 'moved');
  const projects = JSON.parse(fs.readFileSync(path.join(conf, '.claude.json'), 'utf8')).projects;
  assert.deepEqual(projects[now], { hasTrustDialogAccepted: true, allowedTools: ['Bash'] }, 'the old folder\'s entry, under the new path');
  assert.equal(projects[old], undefined);
  const rec = JSON.parse(fs.readFileSync(path.join(cache, 'installed_plugins.json'), 'utf8')).plugins['zero-friction@zero-friction'].find((x) => x.projectPath === now);
  assert.equal(rec.version, '0.18.1', 'the main checkout\'s version, not the newest');
  assert.equal(rec.installPath, PLUGIN);
  assert.deepEqual(r.json.cleared, ['old@x']);
  const after = JSON.parse(fs.readFileSync(path.join(cache, 'installed_plugins.json'), 'utf8')).plugins;
  assert.ok(!Object.values(after).flat().some((x) => x.projectPath === old), 'no record left for the old folder');
  assert.ok(!fs.existsSync(log), 'nothing is downloaded');
  assert.equal(JSON.parse(fs.readFileSync(path.join(now, '.zf-slot'), 'utf8')).adopted, true, 'a hand-made worktree gets ports, never a sweep');
  assert.match(wt(root, 'move', 'ACME-100').stdout, /already there/);
  // Claude Code locks the worktree of a running agent; git would refuse, so the script says what to do.
  git(root, 'worktree', 'lock', now);
  const locked = wt(root, 'move', 'ACME-100', '--to', path.join(dir, 'elsewhere'));
  assert.notEqual(locked.code, 0); assert.match(locked.stderr, /locked.*git worktree unlock/);
});

test('trust moves only from a trusted folder, spelled like the old key', async () => {
  const { moveTrust } = await import('../../scripts/lib/claude-trust.mjs');
  const file = path.join(tmp('zf-conf-'), '.claude.json');
  fs.writeFileSync(file, JSON.stringify({ other: 1, projects: { 'C:/Dev/acme-design/.claude/worktrees/ACME-100': { hasTrustDialogAccepted: true }, 'C:/Dev/x': { hasTrustDialogAccepted: false } } }));
  assert.equal(moveTrust('C:\\dev\\acme-design\\.claude\\worktrees\\ACME-100', 'C:\\Dev\\worktrees\\acme-design\\ACME-100', { file, platform: 'win32' }), 'moved');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(data.projects).sort(), ['C:/Dev/worktrees/acme-design/ACME-100', 'C:/Dev/x']);
  assert.equal(data.other, 1, 'the rest of the file stays');
  assert.equal(moveTrust('C:\\Dev\\x', 'C:\\Dev\\y', { file, platform: 'win32' }), 'not trusted', 'no trust is made');
  assert.equal(moveTrust('C:\\Dev\\none', 'C:\\Dev\\y', { file, platform: 'win32' }), 'no entry');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).projects['C:/Dev/y'], undefined);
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

test('a worktree made by hand and only adopted is not isolated; the main checkout is found from any worktree', async () => {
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
  assert.equal(deliveriesDir(made), path.join(made, '.zero-friction', 'deliveries'), 'plans stay in the worktree the session works in');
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
  const gitdir = git(old, 'rev-parse', '--absolute-git-dir');
  for (const f of ['logs/HEAD', 'HEAD', 'index']) if (fs.existsSync(path.join(gitdir, f))) fs.utimesSync(path.join(gitdir, f), past, past);
  assert.deepEqual(sweepWorktrees(root, Date.now(), 6, cfg), ['old']);
  assert.ok(!fs.existsSync(old)); assert.ok(fs.existsSync(recent));
  assert.ok(fs.existsSync(dir));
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
  const env = { ...process.env, CLAUDE_CODE_PLUGIN_CACHE_DIR: cache, CODEX_HOME: tmp('zf-codex-'), ZF_CONFIG_HOME: USER_CONFIG_HOME };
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

test('a base that expired is said, --hours keeps it longer, and create --base names the start', () => {
  const { root, dir } = outside();
  git(root, 'checkout', '-q', '-b', 'ACME-100'); write(root, 'dev.txt', 'issue\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'issue'); git(root, 'checkout', '-q', 'main');
  assert.equal(run('delivery/worktree-base.mjs', { args: ['set', 'ACME-100', '--hours', '72', '--json'], cwd: root }).json.hours, 72);
  const common = git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  const f = path.join(common, 'zero-friction-worktree-base.json');
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, JSON.stringify({ ...d, at: new Date(Date.now() - 80 * 3600e3).toISOString() }));
  const a = wt(root, 'create', 'A');
  assert.equal(a.code, 0, a.stderr);
  assert.match(a.stderr, /the base ACME-100 set at .* expired after 72 h/);
  assert.ok(!fs.existsSync(path.join(a.stdout.trim(), 'dev.txt')), 'started without the base');
  assert.match(JSON.parse(fs.readFileSync(path.join(a.stdout.trim(), '.zf-slot'), 'utf8')).note, /expired/, 'the session is told too');
  assert.match(run('delivery/worktree-base.mjs', { args: ['show'], cwd: root }).stdout, /No base in effect \(the base ACME-100/);
  const b = wt(root, 'create', 'B', '--base', 'ACME-100');
  assert.equal(b.code, 0, b.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'B', 'dev.txt')), 'built on the branch named with --base');
  assert.doesNotMatch(b.stderr, /expired/);
  assert.match(wt(root, 'create', 'C', '--base', 'nope').stderr, /--base nope: no such branch or commit/);
});

test('removing a worktree stops its codegraph daemon and drops its plugin install records', { skip: process.platform === 'win32' && 'uses sh to start a stand-in daemon' }, async () => {
  const { root } = outside();
  const made = wt(root, 'create', 'cg').stdout.trim();
  // A stand-in daemon: a process whose command line names codegraph, with its pid where codegraph writes it.
  const daemonDir = tmp('zf-cgd-'); const script = path.join(daemonDir, 'codegraph-daemon.js');
  fs.writeFileSync(script, 'setInterval(() => {}, 1000);');
  // Started through a shell that exits at once, so the daemon is not this test's child (a child would stay a zombie).
  const pid = Number(spawnSync('sh', ['-c', `"${process.execPath}" "${script}" >/dev/null 2>&1 & echo $!`], { encoding: 'utf8' }).stdout.trim());
  const child = { pid };
  write(made, '.codegraph/daemon.pid', JSON.stringify({ pid, version: '1.6.7' }));
  // Not this repository's ignore rules: keep .codegraph out of git status as a real project does.
  fs.appendFileSync(path.join(git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'info', 'exclude'), '.codegraph/\n');
  const cache = tmp('zf-cache-');
  fs.writeFileSync(path.join(cache, 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
    'zero-friction@zero-friction': [{ scope: 'project', projectPath: root, installPath: PLUGIN }, { scope: 'project', projectPath: made, installPath: PLUGIN }],
    'context-mode@context-mode': [{ scope: 'project', projectPath: made, installPath: PLUGIN }] } }));
  const r = run('worktree/wt.mjs', { args: ['remove', 'cg', '--json'], cwd: root, env: { CLAUDE_CODE_PLUGIN_CACHE_DIR: cache } });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.json.codegraph, 'stopped');
  assert.ok(!fs.existsSync(made));
  let dead = false; try { process.kill(child.pid, 0); } catch { dead = true; }
  assert.ok(dead, 'the daemon is gone');
  assert.deepEqual(r.json.plugins.sort(), ['context-mode@context-mode', 'zero-friction@zero-friction']);
  const left = JSON.parse(fs.readFileSync(path.join(cache, 'installed_plugins.json'), 'utf8')).plugins;
  assert.deepEqual(left, { 'zero-friction@zero-friction': [{ scope: 'project', projectPath: root, installPath: PLUGIN }] }, 'the main checkout keeps its record');
});

test('worktree.install auto runs the lockfile\'s frozen install', async () => {
  const { installCommandFor } = await import('../../scripts/lib/worktree-create.mjs');
  const d = tmp('zf-lock-');
  assert.equal(installCommandFor(d, 'auto'), '');
  write(d, 'package-lock.json', '{}'); assert.equal(installCommandFor(d, 'auto'), 'npm ci');
  write(d, 'yarn.lock', ''); assert.equal(installCommandFor(d, 'auto'), 'yarn install --frozen-lockfile');
  write(d, '.yarnrc.yml', ''); assert.equal(installCommandFor(d, 'auto'), 'yarn install --immutable');
  write(d, 'pnpm-lock.yaml', ''); assert.equal(installCommandFor(d, 'auto'), 'pnpm install --frozen-lockfile');
  assert.equal(installCommandFor(d, 'make deps'), 'make deps');
  assert.equal(installCommandFor(d, ''), '');
});

test('worktrees follow the main checkout\'s plugin versions and records of gone worktrees are dropped', async () => {
  const { alignInstalls, dropStaleInstalls } = await import('../../scripts/lib/plugin-scope.mjs');
  const { root, dir } = outside();
  const a = wt(root, 'create', 'A').stdout.trim(); const b = wt(root, 'create', 'B').stdout.trim();
  const cache = tmp('zf-cache-'); const file = path.join(cache, 'installed_plugins.json');
  const copy = tmp('zf-copy-');
  const gone = path.join(dir, 'GONE'); const elsewhere = path.join(tmp('zf-x-'), 'not-mounted');
  fs.writeFileSync(file, JSON.stringify({ version: 2, plugins: {
    'zero-friction@zero-friction': [
      { scope: 'local', projectPath: root, installPath: copy, version: '0.20.0' },
      { scope: 'local', projectPath: a, installPath: '/old', version: '0.19.1', installedAt: 'then' },
      { scope: 'local', projectPath: gone, installPath: '/old', version: '0.18.1' },
      { scope: 'local', projectPath: elsewhere, installPath: '/old', version: '0.18.1' }],
    'gone-copy@x': [{ scope: 'project', projectPath: root, installPath: path.join(copy, 'missing'), version: '2.0.0' }, { scope: 'project', projectPath: a, installPath: '/x', version: '1.0.0' }] } }));
  const aligned = alignInstalls(root, [a, b], { file });
  assert.deepEqual(aligned.map((x) => [path.basename(x.wt), x.id, x.from, x.to]), [['A', 'zero-friction@zero-friction', '0.19.1', '0.20.0'], ['B', 'zero-friction@zero-friction', null, '0.20.0']]);
  let data = JSON.parse(fs.readFileSync(file, 'utf8')).plugins;
  const recA = data['zero-friction@zero-friction'].find((r) => r.projectPath === a);
  assert.deepEqual([recA.version, recA.installPath, recA.installedAt], ['0.20.0', copy, 'then']);
  assert.equal(data['gone-copy@x'].find((r) => r.projectPath === a).version, '1.0.0', 'a main copy that is gone gives nothing to copy');
  assert.deepEqual(alignInstalls(root, [a, b], { file }), [], 'nothing twice');
  const dropped = dropStaleInstalls([dir, path.join(root, '.claude', 'worktrees')], { file });
  assert.deepEqual(dropped, [{ id: 'zero-friction@zero-friction', path: gone }]);
  data = JSON.parse(fs.readFileSync(file, 'utf8')).plugins;
  assert.ok(data['zero-friction@zero-friction'].some((r) => r.projectPath === elsewhere), 'a folder outside the worktree folders is never dropped');
  // The same through wt.mjs and at session start.
  fs.writeFileSync(file, JSON.stringify({ version: 2, plugins: { 'zero-friction@zero-friction': [
    { scope: 'local', projectPath: root, installPath: copy, version: '0.21.0' }, { scope: 'local', projectPath: a, installPath: copy, version: '0.20.0' }] } }));
  const r = run('worktree/wt.mjs', { args: ['plugins', '--json'], cwd: root, env: { CLAUDE_CODE_PLUGIN_CACHE_DIR: cache } });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.aligned.map((x) => [path.basename(x.wt), x.to]), [['A', '0.21.0'], ['B', '0.21.0']]);
  fs.writeFileSync(file, JSON.stringify({ version: 2, plugins: { 'context-mode@context-mode': [
    { scope: 'local', projectPath: root, installPath: copy, version: '2.1.7' }, { scope: 'local', projectPath: b, installPath: copy, version: '2.2.24' }] } }));
  const ctx = run('hooks/session-start.mjs', { input: { cwd: a, hook_event_name: 'SessionStart' }, env: { CLAUDE_CODE_PLUGIN_CACHE_DIR: cache } }).json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /Set the plugins of (A, B|B, A) to the main checkout's versions \(context-mode 2\.1\.7\)/);
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).plugins['context-mode@context-mode'].every((x) => x.version === '2.1.7'), 'never a newer version than the main checkout\'s');
});

test('a duplicate record in another letter case is dropped on Windows, keeping the one spelled like the disk', async () => {
  const { dropMisspelledInstalls } = await import('../../scripts/lib/plugin-scope.mjs');
  const file = path.join(tmp('zf-cache-'), 'installed_plugins.json');
  fs.writeFileSync(file, JSON.stringify({ version: 2, plugins: { 'zero-friction@zero-friction': [
    { scope: 'local', projectPath: 'C:\\Dev\\acme-design', version: '0.20.0' },
    { scope: 'local', projectPath: 'C:\\dev\\acme-design', version: '0.19.0' },
    { scope: 'project', projectPath: 'C:\\dev\\acme-design', version: '0.18.0' }] } }));
  const spell = () => 'C:\\Dev\\acme-design';
  assert.deepEqual(dropMisspelledInstalls(['c:\\dev\\acme-design'], { file, platform: 'win32', spell }), [{ id: 'zero-friction@zero-friction', path: 'C:\\dev\\acme-design' }]);
  const left = JSON.parse(fs.readFileSync(file, 'utf8')).plugins['zero-friction@zero-friction'];
  assert.deepEqual(left.map((r) => `${r.scope} ${r.projectPath}`), ['local C:\\Dev\\acme-design', 'project C:\\dev\\acme-design'], 'a record with no correctly spelled twin stays');
  assert.deepEqual(dropMisspelledInstalls(['/a'], { file, platform: 'linux' }), []);
});

test('samePath ignores letter case only where the file system does', async () => {
  const { samePath } = await import('../../scripts/lib/worktree-paths.mjs');
  assert.equal(samePath('/w/App', '/w/app', 'win32'), true);
  assert.equal(samePath('/w/App', '/w/app', 'linux'), false);
  assert.equal(samePath('/w/app/', '/w/app', 'linux'), true);
});

// A finished worktree goes with its branch: a person found a dozen on their machine, days after the work was
// integrated, because the removal ran from inside the worktree and failed without a word.
function landedSetup() {
  const { root, dir } = outside();
  const done = wt(root, 'create', 'done').stdout.trim();
  write(done, 'done.txt', 'done\n'); git(done, 'add', '-A'); git(done, 'commit', '-q', '-m', 'done');
  // Integrated as one change on main, which also moved on: the commits differ, the files are the same.
  write(root, 'other.txt', 'other\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'other');
  write(root, 'done.txt', 'done\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'done, squashed');
  const open = wt(root, 'create', 'open').stdout.trim();
  write(open, 'open.txt', 'open\n'); git(open, 'add', '-A'); git(open, 'commit', '-q', '-m', 'open');
  const dirty = wt(root, 'create', 'dirty').stdout.trim();
  write(dirty, 'dirty.txt', 'x\n'); git(dirty, 'add', '-A'); git(dirty, 'commit', '-q', '-m', 'dirty');
  git(root, 'merge', '-q', '--no-edit', 'dirty');
  write(dirty, 'loose.txt', 'not committed\n');
  return { root, dir, done, open, dirty };
}

test('wt.mjs finish --all removes worktrees whose work landed in their base, with their branch, and says why the rest stay', () => {
  const { root, done, open, dirty } = landedSetup();
  const dry = wt(root, 'finish', '--all', '--dry-run', '--json');
  assert.equal(dry.code, 0, dry.stderr);
  const by = Object.fromEntries(dry.json.map((r) => [path.basename(r.path), r]));
  assert.equal(by.done.done, 'would remove'); assert.equal(by.done.kind, 'landed');
  assert.equal(by.open.done, 'kept'); assert.match(by.open.reason, /no other branch or remote/);
  assert.equal(by.dirty.done, 'kept'); assert.match(by.dirty.reason, /loose\.txt/);
  assert.ok(fs.existsSync(done), '--dry-run removes nothing');
  const r = wt(root, 'finish', '--all', '--json');
  assert.equal(r.code, 0, r.stderr);
  assert.ok(!fs.existsSync(done)); assert.equal(git(root, 'branch', '--list', 'done'), '', 'its branch goes too, though its commit is only on it');
  assert.ok(fs.existsSync(open)); assert.ok(fs.existsSync(dirty));
  assert.notEqual(git(root, 'branch', '--list', 'open'), '');
});

test('a finished worktree a session runs in is marked, and the next session start removes it unless work came after', async () => {
  const { sweepWorktrees } = await import('../../scripts/lib/worktrees.mjs');
  const { root, done } = landedSetup();
  const cfg = { worktree: { dir: '../worktrees/{repo}' } };
  const r = wt(done, 'finish', '--json');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json[0].done, 'marked');
  assert.ok(JSON.parse(fs.readFileSync(path.join(done, '.zf-slot'), 'utf8')).finished);
  assert.deepEqual(sweepWorktrees(root, Date.now(), 6, cfg, { current: root }), [], 'the session that marked it may still be open: an hour first');
  const later = Date.now() + 2 * 3600e3;
  assert.deepEqual(sweepWorktrees(root, later, 6, cfg, { current: done }), [], 'never the checkout the session runs in');
  assert.deepEqual(sweepWorktrees(root, later, 6, cfg, { current: root }), ['done'], 'marked: no six-hour wait');
  assert.equal(git(root, 'branch', '--list', 'done'), '');
  // Picked up again after the mark: the mark goes and the worktree stays.
  const again = wt(root, 'create', 'again').stdout.trim();
  run('worktree/wt.mjs', { args: ['finish'], cwd: again });
  const slot = path.join(again, '.zf-slot');
  assert.ok(JSON.parse(fs.readFileSync(slot, 'utf8')).finished);
  write(again, 'more.txt', 'more\n'); git(again, 'add', '-A'); git(again, 'commit', '-q', '-m', 'more');
  assert.deepEqual(sweepWorktrees(root, later, 6, cfg, { current: root }), []);
  assert.ok(fs.existsSync(again)); assert.equal(JSON.parse(fs.readFileSync(slot, 'utf8')).finished, undefined);
});

test('finish takes a named pushed worktree, --all leaves it, and another tool\'s worktree needs --force', () => {
  const { root } = outside();
  const bare = path.join(tmp('zf-remote-'), 'r.git');
  git(root, 'init', '-q', '--bare', bare); git(root, 'remote', 'add', 'origin', bare); git(root, 'push', '-q', 'origin', 'main');
  const p = wt(root, 'create', 'pushed').stdout.trim();
  write(p, 'p.txt', 'p\n'); git(p, 'add', '-A'); git(p, 'commit', '-q', '-m', 'p'); git(p, 'push', '-q', 'origin', 'pushed');
  assert.equal(wt(root, 'finish', '--all', '--json').json.find((r) => r.branch === 'pushed').done, 'kept');
  const r = wt(root, 'finish', 'pushed', '--json');
  assert.equal(r.json[0].done, 'removed', r.stderr); assert.equal(r.json[0].kind, 'pushed');
  assert.equal(git(root, 'branch', '--list', 'pushed'), '');
  assert.match(git(root, 'branch', '-r'), /origin\/pushed/, 'the remote branch stays');
});

test('the exit gate names a worktree whose work is already in its base, once', () => {
  const { root } = landedSetup();
  const input = { session_id: `fin-${Date.now()}`, cwd: root, hook_event_name: 'Stop' };
  const a = run('hooks/exit-gate.mjs', { input, cwd: root });
  assert.equal(a.json?.decision, 'block', a.stderr);
  assert.match(a.json.reason, /done \(done\): its work is in main/);
  assert.doesNotMatch(a.json.reason, /open \(open\)/);
  assert.equal(run('hooks/exit-gate.mjs', { input, cwd: root }).json, null, 'once');
});

test('a change that only undoes something its base added has not landed, even if the default branch looks the same', () => {
  const { root } = outside();
  git(root, 'checkout', '-q', '-b', 'DEV'); write(root, 'a.txt', 'dev\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'dev'); git(root, 'checkout', '-q', 'main');
  const w = wt(root, 'create', 'undo', '--base', 'DEV').stdout.trim();
  fs.rmSync(path.join(w, 'a.txt')); git(w, 'add', '-A'); git(w, 'commit', '-q', '-m', 'undo');
  const r = wt(root, 'finish', '--all', '--json');
  assert.equal(r.json.find((x) => x.branch === 'undo').done, 'kept');
  assert.ok(fs.existsSync(w));
});

test('worktrees created at the same time all keep their plugin install records', async () => {
  const { root } = outside();
  const cache = tmp('zf-cache-'); const file = path.join(cache, 'installed_plugins.json');
  const copy = tmp('zf-copy-');
  const installed = { version: 2, plugins: { 'zero-friction@zero-friction': [{ scope: 'local', projectPath: root, installPath: copy, version: '0.32.0' }] } };
  fs.writeFileSync(file, JSON.stringify(installed));
  const wts = Array.from({ length: 8 }, (_, i) => path.join(tmp('zf-par-'), `w${i}`));
  wts.forEach((w) => fs.mkdirSync(w));
  const script = path.join(tmp('zf-s-'), 'add.mjs');
  fs.writeFileSync(script, `import { repeatInstalls } from ${JSON.stringify(path.join(PLUGIN, 'scripts/lib/plugin-scope.mjs'))};\nconst [root, wt, file] = process.argv.slice(2);\nconst installed = JSON.parse(process.env.INST);\nfor (let i = 0; i < 20; i++) repeatInstalls(root, wt + '-' + i, { installed, file, log: () => {} });\n`);
  const { spawn } = await import('node:child_process');
  await Promise.all(wts.map((w) => new Promise((ok) => spawn(process.execPath, [script, root, w, file], { env: { ...process.env, INST: JSON.stringify(installed) }, stdio: 'ignore' }).on('exit', ok))));
  const recs = JSON.parse(fs.readFileSync(file, 'utf8')).plugins['zero-friction@zero-friction'];
  assert.equal(recs.length, 1 + 8 * 20, 'no record lost to another writer');
  assert.ok(!fs.existsSync(`${file}.zf-lock`));
});

test('wt.mjs plugins --update runs the update from the main checkout, then aligns the worktrees', async () => {
  const { updateFromMain } = await import('../../scripts/lib/plugin-scope.mjs');
  const root = '/r';
  const installed = { plugins: { 'zero-friction@zero-friction': [{ scope: 'project', projectPath: root }, { scope: 'local', projectPath: '/r-wt' }], 'other@x': [{ scope: 'user' }] } };
  const calls = [];
  const r = updateFromMain(root, { installed, run: (id, scope, cwd) => { calls.push([id, scope, cwd]); return { ok: true, output: 'updated' }; } });
  assert.deepEqual(calls, [['zero-friction@zero-friction', 'project', '/r']]);
  assert.equal(r[0].ok, true);
  assert.deepEqual(updateFromMain(root, { installed, ids: ['context-mode'], run: () => ({ ok: true }) }), []);
});

test('wt.mjs remove --discard throws away staged work, and a folder left with only links goes too', async () => {
  const { removeLinkOnly } = await import('../../scripts/lib/worktrees.mjs');
  const { root } = outside();
  const w = wt(root, 'create', 'staged').stdout.trim();
  write(w, 'a.txt', 'a\n'); git(w, 'add', 'a.txt');
  const kept = wt(root, 'remove', 'staged');
  assert.equal(kept.code, 1); assert.match(kept.stdout + kept.stderr, /a\.txt[\s\S]*--discard/);
  const r = wt(root, 'remove', 'staged', '--discard', '--json');
  assert.equal(r.code, 0, r.stderr); assert.deepEqual(r.json.discarded, ['a.txt']);
  assert.ok(!fs.existsSync(w));
  const left = tmp('zf-left-'); const target = tmp('zf-target-');
  write(target, 'keep.txt', 'keep');
  fs.mkdirSync(path.join(left, 'sub'));
  fs.symlinkSync(target, path.join(left, 'node_modules'), 'dir');
  fs.symlinkSync(path.join(target, 'keep.txt'), path.join(left, 'sub', 'link.txt'));
  assert.equal(removeLinkOnly(left), 'removed');
  assert.ok(!fs.existsSync(left)); assert.ok(fs.existsSync(path.join(target, 'keep.txt')), 'a link is never followed');
  const real = tmp('zf-real-'); write(real, 'x/file.txt', 'x');
  assert.match(removeLinkOnly(real), /file\.txt$/); assert.ok(fs.existsSync(real));
});

test('a lock whose holder is gone is taken over at once, and a live one is waited for only briefly', async () => {
  const { lockInstalled } = await import('../../scripts/lib/plugin-scope.mjs');
  const file = path.join(tmp('zf-lock-'), 'installed_plugins.json');
  fs.mkdirSync(`${file}.zf-lock`); fs.writeFileSync(path.join(`${file}.zf-lock`, 'pid'), '999999');
  const t = Date.now(); const release = lockInstalled(file);
  assert.ok(release && Date.now() - t < 1000, 'a dead holder\'s lock is taken over');
  const t2 = Date.now(); assert.equal(lockInstalled(file, { waitMs: 300 }), null); assert.ok(Date.now() - t2 < 2000);
  release(); assert.ok(!fs.existsSync(`${file}.zf-lock`));
});
