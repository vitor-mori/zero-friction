import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp } from './helpers.mjs';
import { sh } from '../../scripts/lib/run.mjs';
import { startDetached } from '../../scripts/ui/serve/process.mjs';
import { readNxProjects } from '../../scripts/setup/nx-projects.mjs';
import { isWsl, wslDistro, windowsDrive, decodeWslOutput, runningDistros, windowsExe, withWslDistro } from '../../scripts/lib/platform.mjs';
import { wslCheck } from '../../scripts/setup/wsl-check.mjs';
import { findings, portableCommand, programsOf, checkHooks } from '../../scripts/setup/hook-portability.mjs';
import { portsOf, testPortsOf } from '../../scripts/lib/worktrees.mjs';
import { loadConfig, userMaySet, normalizeConfig } from '../../scripts/lib/config.mjs';
import { validateConfig } from '../../scripts/config/config.mjs';
import { wslLine, fit, readCore, LIMIT } from '../../hooks/session-start.mjs';

const utf16 = (s) => Buffer.from(`\uFEFF${s}`, 'utf16le');
const hookFile = (cmds, extra = {}) => ({ hooks: { UserPromptSubmit: [{ hooks: cmds.map((c) => (typeof c === 'string' ? { type: 'command', command: c } : c)) }] }, ...extra });

test('WSL is told by WSL_DISTRO_NAME or the kernel release; /mnt/<letter>/ is a Windows drive', () => {
  assert.equal(isWsl({ env: { WSL_DISTRO_NAME: 'acme-design' }, platform: 'linux', osrelease: '' }), true);
  assert.equal(isWsl({ env: {}, platform: 'linux', osrelease: '6.6.87.2-microsoft-standard-WSL2\n' }), true);
  assert.equal(isWsl({ env: {}, platform: 'linux', osrelease: '6.8.0-45-generic' }), false);
  assert.equal(isWsl({ env: { WSL_DISTRO_NAME: 'x' }, platform: 'win32' }), false, 'Windows itself is not WSL');
  assert.equal(windowsDrive('/mnt/c/Dev/acme-design'), 'c');
  assert.equal(windowsDrive('/mnt/D'), 'd');
  assert.equal(windowsDrive('/mnt/wsl/x'), null);
  assert.equal(windowsDrive('/home/v/dev/acme-design'), null);
});

test("Windows' programs are found from the mounts, without PATH: any drive, any mount root", () => {
  const only = (p) => (f) => f === p;
  const c = 'drivers /usr/lib/wsl/drivers 9p ro,aname=drivers;fmask=222 0 0\nC:\\134 /mnt/c 9p rw,noatime,aname=drvfs;path=C:\\;uid=1000,cache=0x5 0 0\n';
  const at = '/mnt/c/Windows/System32/rundll32.exe';
  assert.equal(windowsExe('rundll32.exe', { platform: 'linux', mounts: c, exists: only(at) }), at);
  const two = `${c}D:\\134 /win\\040dows/d 9p rw,aname=drvfs;path=D:\\ 0 0\n`;
  assert.equal(windowsExe('cmd.exe', { platform: 'linux', mounts: two, exists: only('/win dows/d/Windows/System32/cmd.exe') }), '/win dows/d/Windows/System32/cmd.exe');
  assert.equal(windowsExe('cmd.exe', { platform: 'linux', mounts: 'C: /c drvfs rw,noatime 0 0', exists: () => true }), '/c/Windows/System32/cmd.exe', 'WSL 1');
  assert.equal(windowsExe('cmd.exe', { platform: 'linux', mounts: '/dev/sda / ext4 rw 0 0', exists: () => true }), 'cmd.exe', 'no Windows drive: the bare name');
  assert.equal(windowsExe('rundll32.exe', { platform: 'win32', env: { SystemRoot: 'D:\\Windows' }, exists: () => true }), 'D:\\Windows\\System32\\rundll32.exe');
  assert.equal(windowsExe('rundll32.exe', { platform: 'win32', env: {}, exists: () => true }), 'rundll32.exe');
});

test('a project command started from WSL gets the distro name, which `code` needs to not open an empty window', () => {
  const distro = () => 'zero';
  assert.deepEqual(withWslDistro({ A: '1', WSL_DISTRO_NAME: '' }, { wsl: true, distro }), { A: '1', WSL_DISTRO_NAME: 'zero' });
  const named = { WSL_DISTRO_NAME: 'x' };
  assert.equal(withWslDistro(named, { wsl: true, distro }), named);
  assert.deepEqual(withWslDistro({ A: '1' }, { wsl: false, distro }), { A: '1' });
  assert.deepEqual(withWslDistro({ A: '1' }, { wsl: true, distro: () => '' }), { A: '1' });
});

test('in a real WSL without WSL_DISTRO_NAME, the commands the plugin runs still see the name', { skip: !(isWsl({ env: {} }) && wslDistro({})) && 'not WSL' }, async () => {
  const name = wslDistro({});
  const dir = tmp();
  const had = process.env.WSL_DISTRO_NAME;
  process.env.WSL_DISTRO_NAME = '';
  try {
    assert.equal(wslDistro(), name, 'set but empty, which wslpath refuses');
    assert.equal(sh('echo "[$WSL_DISTRO_NAME]"', dir).output.trim(), `[${name}]`);
    const { child } = startDetached(dir, 0, { name: 'app', start: 'echo "$WSL_DISTRO_NAME" > seen' });
    await new Promise((r) => child.once('close', r));
    assert.equal(fs.readFileSync(path.join(dir, 'seen'), 'utf8').trim(), name);
    try { readNxProjects(dir, 'echo "$WSL_DISTRO_NAME" > nx-seen; false'); } catch {}
    assert.equal(fs.readFileSync(path.join(dir, 'nx-seen'), 'utf8').trim(), name);
  } finally { if (had === undefined) delete process.env.WSL_DISTRO_NAME; else process.env.WSL_DISTRO_NAME = had; }
});

test('running distros are read from wsl.exe in UTF-16 or UTF-8, and a missing wsl.exe is unknown, not none', () => {
  assert.equal(decodeWslOutput(utf16('Ubuntu\r\nacme-design\r\n')), 'Ubuntu\r\nacme-design\r\n');
  assert.deepEqual(runningDistros({ run: () => ({ status: 0, stdout: utf16('Ubuntu\r\nacme-design\r\n') }) }), ['Ubuntu', 'acme-design']);
  assert.deepEqual(runningDistros({ run: () => ({ status: 0, stdout: Buffer.from('zero\n') }) }), ['zero']);
  assert.equal(runningDistros({ run: () => ({ error: new Error('ENOENT'), status: null }) }), null);
  assert.equal(runningDistros({ run: () => { throw new Error('no interop'); } }), null);
});

test('wsl-check: a repository on /mnt/c is a finding; several running distros with portShift 0 are a note', () => {
  const env = { WSL_DISTRO_NAME: 'acme-design' };
  const two = () => ({ status: 0, stdout: utf16('acme-design\r\nzero\r\n') });
  const outside = wslCheck('/home/v/dev/acme-design', normalizeConfig({}), { env: {}, platform: 'linux', osrelease: 'generic' });
  assert.equal(outside.wsl, false);
  assert.deepEqual([outside.findings, outside.notes], [[], []]);
  const onC = wslCheck('/mnt/c/Dev/acme-design', normalizeConfig({}), { env, platform: 'linux', run: two });
  assert.deepEqual(onC.findings.map((f) => f.kind), ['windows-drive']);
  assert.match(onC.findings[0].fix, /~\/dev/);
  assert.deepEqual(onC.notes.map((n) => n.kind), ['shared-ports']);
  assert.match(onC.notes[0].fix, /worktree\.portShift 100 --user/);
  const shifted = wslCheck('/home/v/dev/acme-design', normalizeConfig({ worktree: { portShift: 100 } }), { env, platform: 'linux', run: two });
  assert.deepEqual([shifted.findings, shifted.notes], [[], []]);
  assert.deepEqual(wslCheck('/home/v/dev/p', normalizeConfig({}), { env, platform: 'linux', run: () => ({ status: 0, stdout: utf16('acme-design\r\n') }) }).notes, [], 'one distro: no conflict');
  assert.deepEqual(wslCheck('/home/v/dev/p', normalizeConfig({}), { env, platform: 'linux', run: () => ({ status: 1 }) }).running, null);
});

test('session start says once that a WSL repository sits on a Windows drive, in one short line that fits the budget', () => {
  const opts = { env: { WSL_DISTRO_NAME: 'acme-design' }, platform: 'linux' };
  const line = wslLine('/mnt/c/Dev/acme-design', opts);
  assert.match(line, /^- WSL with the repository on Windows drive C:/);
  assert.ok(line.length < 200, String(line.length));
  assert.equal(wslLine('/home/v/dev/acme-design', opts), '');
  assert.equal(wslLine('/mnt/c/Dev/x', { env: {}, platform: 'linux', osrelease: 'generic' }), '');
  const many = Array.from({ length: 200 }, (_, i) => `- line ${i} ${'x'.repeat(60)}`);
  const text = fit(readCore(), [line, ...many]);
  assert.ok(text.length <= LIMIT);
  assert.ok(text.includes(line), 'first state line, the last one cut');
});

test('hook-portability lists hook and status line commands that run on one system only', () => {
  const s = hookFile(['codegraph.cmd prompt-hook', 'codegraph prompt-hook', 'node "${CLAUDE_PROJECT_DIR}/.claude/hooks/x.mjs"', 'node scripts/hook.mjs', 'npx tsc --noEmit',
    'node C:\\Users\\v\\hook.mjs', '%LOCALAPPDATA%\\tool\\bin\\tool.cmd run', '/home/v/.local/bin/rtk hook', '~/bin/x.sh', 'cd app && lint.bat {file}', '/usr/bin/env node x.mjs',
    { type: 'command', command: 'C:\\Tools\\codegraph.exe', args: ['prompt-hook'] }, '"${CLAUDE_PLUGIN_ROOT}/bin/run.cmd"'], { statusLine: { type: 'command', command: 'pwsh -File C:\\s\\status.ps1' } });
  const f = findings(s, { env: { PATH: '' }, platform: 'linux' });
  assert.deepEqual(f.map((x) => x.command), ['codegraph.cmd prompt-hook', 'node C:\\Users\\v\\hook.mjs', '%LOCALAPPDATA%\\tool\\bin\\tool.cmd run', '/home/v/.local/bin/rtk hook', '~/bin/x.sh', 'cd app && lint.bat {file}', 'C:\\Tools\\codegraph.exe', 'pwsh -File C:\\s\\status.ps1']);
  assert.match(f.find((x) => x.command.startsWith('C:\\Tools')).reason, /exec form/);
  assert.equal(f.find((x) => x.where === 'statusLine').word, 'C:\\s\\status.ps1');
  assert.deepEqual(programsOf('cd "a b" && foo.cmd x | grep y; tool.exe').map((p) => p.text), ['cd', 'foo.cmd', 'grep', 'tool.exe']);
});

test('hook-portability --fix rewrites only what keeps working on every machine that ran it', () => {
  const bin = tmp('zf-bin-');
  const exe = (name) => { const f = write(bin, name, '#!/bin/sh\n'); fs.chmodSync(f, 0o755); };
  exe('rtk'); exe('codegraph'); exe('tool');
  const linux = { env: { PATH: bin }, platform: 'linux' };
  assert.equal(portableCommand('tool.exe --x', { env: { PATH: '' }, platform: 'linux' }), 'tool --x', 'an .exe is found by its bare name on Windows too');
  assert.equal(portableCommand('codegraph.cmd prompt-hook', linux), null, 'a .cmd alone may be all a Windows machine has: Git Bash would not find the bare name');
  assert.equal(portableCommand('/home/v/.local/bin/rtk hook claude', linux), 'rtk hook claude', 'a bin folder path whose name is on PATH');
  assert.equal(portableCommand('/home/v/.local/bin/nothere x', linux), null);
  assert.equal(portableCommand('/opt/app/run.sh', linux), null, 'not in a bin folder');
  // On Windows a .cmd becomes the bare name only when an npm shim (extensionless) or an .exe sits on PATH too.
  const win = tmp('zf-winbin-');
  write(win, 'codegraph.cmd', '@echo off\n');
  assert.equal(portableCommand('codegraph.cmd prompt-hook', { env: { PATH: win }, platform: 'win32' }), null);
  write(win, 'codegraph', '#!/bin/sh\n');
  assert.equal(portableCommand('codegraph.cmd prompt-hook', { env: { PATH: win }, platform: 'win32' }), 'codegraph prompt-hook');
  assert.equal(findings(hookFile(['cd app && lint.exe {file} && b.exe']), linux)[0].fix, 'cd app && lint {file} && b', 'each program of a line');

  const root = repo({ version: 1 });
  const settings = hookFile(['tool.exe --x', 'codegraph.cmd prompt-hook', 'node mine.mjs'], { permissions: { allow: ['Bash(npm test)'] } });
  write(root, '.claude/settings.json', JSON.stringify(settings));
  write(root, '.claude/settings.local.json', JSON.stringify(hookFile(['C:\\only\\here.exe'])));
  const dry = run('setup/hook-portability.mjs', { args: ['--json'], cwd: root, env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  assert.equal(dry.code, 1);
  assert.deepEqual(dry.json.findings.map((x) => x.command), ['tool.exe --x', 'codegraph.cmd prompt-hook'], 'settings.local.json is per machine: not read');
  assert.match(dry.json.advice, /settings\.local\.json/);
  const fixed = run('setup/hook-portability.mjs', { args: ['--fix'], cwd: root, env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  assert.equal(fixed.code, 1, 'codegraph.cmd is still there');
  assert.match(fixed.stdout, /fixed hooks\.UserPromptSubmit\[0\]\.hooks\[0\]: tool\.exe --x → tool --x/);
  assert.match(fixed.stdout, /codegraph\.cmd prompt-hook.*runs on one system only/);
  const after = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8'));
  assert.deepEqual(after.hooks.UserPromptSubmit[0].hooks.map((h) => h.command), ['tool --x', 'codegraph.cmd prompt-hook', 'node mine.mjs']);
  assert.deepEqual(after.permissions, settings.permissions);
  const clean = repo({ version: 1 });
  write(clean, '.claude/settings.json', JSON.stringify(hookFile(['node "${CLAUDE_PROJECT_DIR}/x.mjs"'])));
  assert.equal(run('setup/hook-portability.mjs', { cwd: clean }).code, 0);
  assert.equal(checkHooks(repo({ version: 1 })).exists, false);
  write(clean, '.claude/settings.json', '{ not json');
  assert.equal(run('setup/hook-portability.mjs', { cwd: clean }).code, 2);
});

test('worktree.portShift moves every port this machine computes, and a person\'s user file may set it', () => {
  const plain = normalizeConfig({ worktree: { portBase: 6100, portsPerSlot: 10, ports: { storybook: 0, app: 1, api: { base: 8080 } } } });
  const shifted = normalizeConfig({ worktree: { portBase: 6100, portsPerSlot: 10, portShift: 100, ports: { storybook: 0, app: 1, api: { base: 8080 } } } });
  assert.deepEqual(portsOf(2, plain), { storybook: 6120, app: 6121, api: 8082, range: [6120, 6129] });
  assert.deepEqual(portsOf(2, shifted), { storybook: 6220, app: 6221, api: 8182, range: [6220, 6229] });
  assert.deepEqual(testPortsOf(0, shifted), { storybook: 7200, app: 7201, api: 9180 }, 'test ports follow');

  assert.equal(userMaySet('worktree.portShift'), true);
  assert.deepEqual(validateConfig(repo({}), { worktree: { dir: '~/wt', portShift: 100 } }, { layer: 'user' }).warnings, []);
  assert.ok(validateConfig(repo({}), { worktree: { portShift: 'a' } }).errors.length, 'an integer');
  const home = tmp('zf-home-');
  write(home, 'config.json', JSON.stringify({ worktree: { portShift: 200, portBase: 7000 } }));
  const userFile = path.join(home, 'config.json');
  const fromUser = loadConfig(repo({ version: 1, worktree: { portShift: 0 } }), { userFile });
  assert.equal(fromUser.config.worktree.portShift, 200, 'the template\'s 0 in the project file keeps the machine\'s shift');
  assert.equal(fromUser.config.worktree.portBase, 6100, 'portBase stays the project\'s');
  assert.deepEqual(fromUser.layers[1].dropped, ['worktree (all but portShift)']);
  assert.equal(loadConfig(repo({ version: 1, worktree: { portShift: 50 } }), { userFile }).config.worktree.portShift, 50, 'a project value still wins');
  const root = repo({ version: 1 });
  const set = run('config/config.mjs', { args: ['set', 'worktree.portShift', '100', '--user'], cwd: root, env: { ZF_CONFIG_HOME: home } });
  assert.equal(set.code, 0, set.stderr);
  assert.equal(run('config/config.mjs', { args: ['get', 'worktree.portShift'], cwd: root, env: { ZF_CONFIG_HOME: home } }).stdout.trim(), '100');
  write(root, '.zf-slot', JSON.stringify({ slot: 0 }));
  assert.equal(run('delivery/ports.mjs', { args: ['--json'], cwd: root, env: { ZF_CONFIG_HOME: home } }).json.ports.storybook, 6200);
});
