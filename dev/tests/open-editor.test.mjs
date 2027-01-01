import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { tmp, run } from './helpers.mjs';
import { splitCommand, editorCommand, showCommand, startDetached, openEditor, windowsProgram } from '../../scripts/worktree/open-editor.mjs';

test('open-editor: the command for a folder, on plain systems, from WSL and with a configured editor', () => {
  assert.deepEqual(editorCommand('/home/me/dev/acme-design'), { bin: 'code', args: ['/home/me/dev/acme-design'], how: 'VS Code (code)' });
  // From inside WSL, VS Code's own `code` script opens a Remote - WSL window by itself: no flag added.
  const wsl = editorCommand('/home/me/dev/acme-design', { wsl: true, distro: 'acme-design' });
  assert.deepEqual([wsl.bin, wsl.args], ['code', ['/home/me/dev/acme-design']]);
  // Windows' own program, called from WSL, needs --remote wsl+<distro> for a distro path.
  const exe = editorCommand('/home/me/dev/acme-design', { command: '"/mnt/c/Program Files/Microsoft VS Code/Code.exe"', wsl: true, distro: 'acme-design' });
  assert.deepEqual([exe.bin, exe.args], ['/mnt/c/Program Files/Microsoft VS Code/Code.exe', ['--remote', 'wsl+acme-design', '/home/me/dev/acme-design']]);
  assert.deepEqual(editorCommand('/home/v/p', { command: 'code.exe --new-window', wsl: true, distro: 'Ubuntu' }).args, ['--remote', 'wsl+Ubuntu', '--new-window', '/home/v/p']);
  // A path on a Windows drive, or a command that already says --remote, is left as it is.
  assert.deepEqual(editorCommand('/mnt/c/Dev/x', { command: 'code.exe', wsl: true, distro: 'U' }).args, ['/mnt/c/Dev/x']);
  assert.deepEqual(editorCommand('/home/v/p', { command: 'code.exe --remote wsl+Other {path}', wsl: true, distro: 'U' }).args, ['--remote', 'wsl+Other', '/home/v/p']);
  // A configured editor with {path}, quotes keeping spaces; without {path} the folder goes last.
  assert.deepEqual(editorCommand('C:\\Dev\\my repo', { command: 'idea --wait "{path}"' }), { bin: 'idea', args: ['--wait', 'C:\\Dev\\my repo'], how: 'editor.command' });
  assert.deepEqual(editorCommand('/p', { command: 'cursor -n' }).args, ['-n', '/p']);
  assert.deepEqual(splitCommand(`a 'b c' "" d`), ['a', 'b c', '', 'd']);
  assert.throws(() => splitCommand('code "x'), /unclosed/);
  assert.equal(showCommand({ bin: 'code', args: ['--remote', 'wsl+U', '/home/a b'] }), 'code --remote wsl+U "/home/a b"');
});

test('open-editor: starts the editor detached and unref\'d, and reports a missing editor', async () => {
  const seen = [];
  const fake = (fail) => (cmd, args, opts) => {
    seen.push({ cmd, args, opts });
    const child = new EventEmitter(); child.pid = 4242; child.unref = () => { child.unrefd = true; };
    setImmediate(() => (fail ? child.emit('error', Object.assign(new Error('spawn x ENOENT'), { code: 'ENOENT' })) : child.emit('spawn')));
    seen.at(-1).child = child;
    return child;
  };
  const ok = await startDetached({ bin: 'code', args: ['/p'] }, { spawnImpl: fake(false), platform: 'linux' });
  assert.deepEqual(ok, { started: true, pid: 4242 });
  assert.equal(seen[0].opts.detached, true); assert.equal(seen[0].opts.stdio, 'ignore'); assert.equal(seen[0].opts.shell, false);
  assert.equal(seen[0].child.unrefd, true);
  const bad = await startDetached({ bin: 'nope', args: ['/p'] }, { spawnImpl: fake(true), platform: 'linux' });
  assert.deepEqual(bad, { started: false, error: 'nope not found' });

  const folder = tmp();
  const r = await openEditor(folder, { editor: { command: 'myeditor {path}' } }, { spawnImpl: fake(false), platform: 'linux', env: {}, wsl: false });
  assert.equal(r.started, true); assert.equal(r.command, `myeditor ${folder}`); assert.equal(seen.at(-1).cmd, 'myeditor');
  const dry = await openEditor(folder, {}, { dryRun: true, platform: 'linux', env: { WSL_DISTRO_NAME: 'acme-design' }, wsl: true });
  assert.equal(dry.dryRun, true); assert.equal(dry.command, `code ${folder}`);
  assert.equal((await openEditor(`${folder}/missing`, {}, { dryRun: true })).usage, true);
});

test('open-editor CLI: --dry-run says what it would run and starts nothing', () => {
  const folder = tmp();
  const r = run('worktree/open-editor.mjs', { args: [folder, '--dry-run', '--json'], cwd: folder, env: { WSL_DISTRO_NAME: '' } });
  assert.equal(r.code, 0, r.stderr); assert.equal(r.json.dryRun, true); assert.match(r.json.command, /^code /);
  assert.equal(run('worktree/open-editor.mjs', { args: [`${folder}/nope`, '--dry-run'], cwd: folder }).code, 2);
});

test('open-editor: from WSL, the `code` shell script under /mnt/<drive>/ is not a Windows program; .exe and .cmd are', () => {
  const script = editorCommand('/home/me/dev/acme-design', { command: '"/mnt/c/Program Files/Microsoft VS Code/bin/code"', wsl: true, distro: 'acme-design' });
  assert.deepEqual(script.args, ['/home/me/dev/acme-design'], 'VS Code\'s code script opens the Remote - WSL window by itself');
  assert.deepEqual(editorCommand('/home/v/p', { command: 'code.cmd', wsl: true, distro: 'U' }).args, ['--remote', 'wsl+U', '/home/v/p']);
  assert.ok(windowsProgram('/mnt/c/Users/v/AppData/Local/Programs/Microsoft VS Code/Code.exe'));
  assert.ok(!windowsProgram('/mnt/c/Program Files/Microsoft VS Code/bin/code'));
});

test('open-editor in WSL: finds the distro without WSL_DISTRO_NAME, refuses without the WSL extension, waits for the connection', async () => {
  const { wslDistro } = await import('../../scripts/lib/platform.mjs');
  const { hasWslExtension, serverPids } = await import('../../scripts/worktree/open-editor.mjs');
  // A process systemd started has an empty WSL_DISTRO_NAME; wslpath -w / still names the distro.
  assert.equal(wslDistro({}, { run: () => ({ status: 0, stdout: '\\\\wsl.localhost\\acme-design\\\n' }) }), 'acme-design');
  assert.equal(wslDistro({}, { run: () => ({ status: 0, stdout: '\\\\wsl$\\Ubuntu\\' }) }), 'Ubuntu');
  assert.equal(wslDistro({}, { run: () => ({ status: 1, stdout: '' }) }), '');
  assert.equal(wslDistro({ WSL_DISTRO_NAME: 'x' }), 'x');
  assert.equal(hasWslExtension('/ext', { readdir: () => ['ms-vscode-remote.remote-wsl-0.99.0', 'other'] }), true);
  assert.equal(hasWslExtension('/ext', { readdir: () => ['ms-python.python-1'] }), false);
  assert.equal(hasWslExtension('', {}), null);
  const proc = { '1': 'bash', '20': '/home/v/.vscode-server/bin/abc/node\0server-main.js', 'self': '' };
  assert.deepEqual([...serverPids({ readdir: () => Object.keys(proc), read: (f) => proc[f.split('/').at(-2)] })], [20]);

  const folder = tmp();
  const fake = () => { const seen = []; const impl = (cmd, args, opts) => { seen.push({ cmd, args, opts }); const c = new EventEmitter(); c.pid = 7; c.unref = () => {}; setImmediate(() => c.emit('spawn')); return c; }; return { seen, impl }; };
  // No extension: nothing starts, the reason says it would open as a network folder.
  const f1 = fake();
  const miss = await openEditor(folder, {}, { spawnImpl: f1.impl, platform: 'linux', env: {}, wsl: true, distro: 'acme-design', extension: false });
  assert.equal(miss.started, false); assert.equal(miss.missingExtension, true); assert.match(miss.error, /network folder/); assert.equal(f1.seen.length, 0);
  // With the extension: the distro goes to `code` in WSL_DISTRO_NAME, and a new server process means connected.
  const f2 = fake(); let calls = 0;
  const ok = await openEditor(folder, {}, { spawnImpl: f2.impl, platform: 'linux', env: { PATH: '/bin' }, wsl: true, distro: 'acme-design', extension: true, pids: () => new Set(calls++ ? [5, 99] : [5]), pause: async () => {} });
  assert.equal(ok.connected, true); assert.equal(f2.seen[0].opts.env.WSL_DISTRO_NAME, 'acme-design');
  // No new server process in time: started, not connected (never told as connected).
  const f3 = fake();
  const late = await openEditor(folder, {}, { spawnImpl: f3.impl, platform: 'linux', env: {}, wsl: true, distro: 'acme-design', extension: true, waitMs: 5, pids: () => new Set([5]), pause: async () => { await new Promise((r) => setTimeout(r, 2)); } });
  assert.equal(late.started, true); assert.equal(late.connected, false);
  // --anyway with no extension starts it, not connected.
  const f4 = fake();
  const any = await openEditor(folder, {}, { spawnImpl: f4.impl, platform: 'linux', env: {}, wsl: true, distro: 'p', extension: false, anyway: true });
  assert.equal(any.started, true); assert.equal(any.connected, false);
});
