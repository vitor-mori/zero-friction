import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openCommand, validUrl } from '../../scripts/ui/open-page.mjs';

test('open-page: the person\'s default browser by platform, no shell reading the address', () => {
  const url = 'http://localhost:4200/?a=1&b=2';
  const exe = (n) => `/mnt/c/Windows/System32/${n}`;
  const wsl = openCommand(url, { platform: 'linux', wsl: true, exe });
  assert.deepEqual([wsl.bin, ...wsl.args], ['/mnt/c/Windows/System32/rundll32.exe', 'url.dll,FileProtocolHandler', url]);
  assert.match(wsl.browser, /Windows' default browser \(from WSL\)/);
  assert.equal(openCommand(url, { platform: 'win32', wsl: false, exe: (n) => n }).bin, 'rundll32.exe');
  assert.deepEqual([openCommand(url, { platform: 'darwin', wsl: false }).bin], ['open']);
  assert.deepEqual([openCommand(url, { platform: 'linux', wsl: false }).bin], ['xdg-open']);
  const own = openCommand(url, { command: '"/opt/fire fox" --new-tab {url}' });
  assert.deepEqual([own.bin, ...own.args], ['/opt/fire fox', '--new-tab', url]);
  assert.deepEqual(openCommand(url, { command: 'firefox' }).args, [url]);
  assert.equal(validUrl(url), true);
  assert.equal(validUrl('file:///etc/passwd'), false);
  assert.equal(validUrl('javascript:alert(1)'), false);
});

test('open-page: a browser that cannot start says why on stderr, for callers that keep only stderr', async () => {
  const { repo, run } = await import('./helpers.mjs');
  const root = repo({ browser: { command: '/nonexistent/zf-browser {url}' } });
  const r = run('ui/open-page.mjs', { cwd: root, args: ['http://localhost:4200/'] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Could not open http:\/\/localhost:4200\/: .*ENOENT.*Set browser\.command/);
  const j = run('ui/open-page.mjs', { cwd: root, args: ['http://localhost:4200/', '--json'] });
  assert.deepEqual([j.code, j.json.started, /ENOENT/.test(j.json.error)], [1, false, true], 'the JSON keeps it too');
});
