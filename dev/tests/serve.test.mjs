import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { repo, write, run, git, tmp } from './helpers.mjs';
import { unitsOf, waves, defaultNames } from '../../scripts/ui/serve/units.mjs';
import { filesOf, stateDir, bootTime, startOf, running } from '../../scripts/ui/serve/process.mjs';

// A free port of this machine, so test files running at the same time never share one.
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const get = (port, p = '/') => new Promise((resolve) => http.get(`http://127.0.0.1:${port}${p}`, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => resolve(b)); }).on('error', () => resolve(null)));
const node = JSON.stringify(process.execPath);

// A tiny server: listens on the port after 200 ms and answers with its name and ZF_TEST_ENV; with a needed port it
// exits unless that one answers first; "boom" exits with an error, "never" never listens.
const SERVER = `import http from 'node:http';
const [port, mode, need] = process.argv.slice(2);
const go = () => http.createServer((q, r) => r.end(JSON.stringify({ mode, env: process.env.ZF_TEST_ENV || '' }))).listen(+port, '127.0.0.1', () => console.log('ready on', port));
if (mode === 'never') setInterval(() => {}, 1000);
else if (mode === 'boom') { console.log('boom: port is taken'); process.exit(3); }
else if (need) http.get('http://127.0.0.1:' + need + '/', (r) => { r.resume(); setTimeout(go, 200); }).on('error', () => { console.log('needed server not up'); process.exit(4); });
else setTimeout(go, 200);
`;

async function project(extra = {}) {
  const [web, api, other] = [await freePort(), await freePort(), await freePort()];
  const root = repo({
    worktree: { ports: { web: { base: web }, api: { base: api }, other: { base: other } } },
    ui: {
      playgrounds: [{ name: 'web', url: 'http://localhost:{port}/', start: `${node} srv.mjs {port} web {port:api}`, needs: ['api'] }],
      services: [{ name: 'api', start: `${node} srv.mjs {port} api`, url: 'http://localhost:{port}/health', env: { ZF_TEST_ENV: 'memory-{port}' } }, ...(extra.services || [])],
    },
  });
  write(root, 'srv.mjs', SERVER);
  return { root, web, api, other };
}
const serve = (root, ...args) => run('ui/serve.mjs', { cwd: root, args: [...args, '--json'] });

test('serve: starts what a playground needs first, with its env, then reuses, reports status and stops only its own', async () => {
  const { root, web, api, other } = await project({ services: [{ name: 'other', start: `${node} srv.mjs {port} other` }] });
  const mine = http.createServer((q, r) => r.end('the person\'s own')).listen(other, '127.0.0.1');
  try {
    const r = serve(root);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.deepEqual(r.json.results.map((x) => [x.name, x.state]), [['api', 'started'], ['web', 'started']], 'the api first, other not asked for');
    assert.ok(r.json.results.every((x) => Number.isInteger(x.pid) && x.log), 'pid and log of each');
    assert.deepEqual(JSON.parse(await get(api)), { mode: 'api', env: `memory-${api}` }, 'env with {port} filled');
    assert.equal(JSON.parse(await get(web)).mode, 'web', 'web came up, so the api answered before it started');

    const again = serve(root, 'web', 'other');
    assert.equal(again.code, 0);
    assert.deepEqual(Object.fromEntries(again.json.results.map((x) => [x.name, x.state])), { api: 'running', web: 'running', other: 'reused' }, 'never restarted, and a server it did not start is used as it is');
    assert.equal(again.json.results.find((x) => x.name === 'web').pid, r.json.results.find((x) => x.name === 'web').pid);

    const st = serve(root, 'status');
    assert.deepEqual(Object.fromEntries(st.json.results.map((x) => [x.name, [x.up, !!x.pid]])), { web: [true, true], api: [true, true], other: [true, false] });

    const left = serve(root, 'stop', 'other');
    assert.equal(left.json.results[0].state, 'left');
    const all = serve(root, 'stop', '--all');
    assert.deepEqual(all.json.results.map((x) => x.state).sort(), ['stopped', 'stopped']);
    assert.equal(await get(web), null, 'web stopped');
    assert.equal(await get(api), null, 'api stopped');
    assert.equal(await get(other), 'the person\'s own', 'the server it did not start still runs');
  } finally { serve(root, 'stop', '--all'); mine.close(); }
});

test('serve: a start that fails gives exit 1 with its log tail, and what needs it is skipped', async () => {
  const { root } = await project();
  write(root, '.zero-friction/config.json', JSON.stringify({
    worktree: { ports: { api: { base: await freePort() }, web: { base: await freePort() } } },
    ui: { playgrounds: [{ name: 'web', url: 'http://localhost:{port}/', start: `${node} srv.mjs {port} web`, needs: ['api'] }], services: [{ name: 'api', start: `${node} srv.mjs {port} boom` }] },
  }));
  try {
    const r = serve(root);
    assert.equal(r.code, 1);
    const by = Object.fromEntries(r.json.results.map((x) => [x.name, x]));
    assert.equal(by.api.state, 'failed');
    assert.match(by.api.note, /exited \(code 3\)/);
    assert.match(by.api.tail, /boom: port is taken/);
    assert.equal(by.web.state, 'skipped');
    assert.match(run('ui/serve.mjs', { cwd: root }).stdout, /boom: port is taken/, 'the human output shows the tail too');
  } finally { serve(root, 'stop', '--all'); }
});

test('serve: a server that never answers times out, stays stoppable; no start, unknown names and loops', async () => {
  const { root } = await project();
  const port = await freePort();
  write(root, '.zero-friction/config.json', JSON.stringify({
    worktree: { ports: { web: { base: port }, app: { base: await freePort() } } },
    ui: { playgrounds: [{ name: 'web', url: 'http://localhost:{port}/', start: `${node} srv.mjs {port} never` }, { name: 'bare', url: 'http://localhost:{port:app}/' }] },
  }));
  try {
    const r = serve(root, 'web', '--timeout', '1');
    assert.equal(r.code, 3, 'still starting: call again');
    assert.equal(r.json.results[0].state, 'starting');
    assert.match(r.json.results[0].note, /did not answer within the call's 1 s; still starting as pid \d+/);
    assert.equal(serve(root, 'stop', 'web').json.results[0].state, 'stopped');
    const bare = serve(root, 'bare', '--timeout', '1');
    assert.match(bare.json.results[0].note, /no command to start it: set ui\.playgrounds\[\]\.start/);
    const unknown = run('ui/serve.mjs', { cwd: root, args: ['nope'] });
    assert.equal(unknown.code, 2);
    assert.match(unknown.stderr, /no playground, service or storybook named "nope"/);
  } finally { serve(root, 'stop', '--all'); }
});

// A process that is not the server: its pid stands for one a reboot gave to someone else.
const stranger = () => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const fakeRecord = (root, name, rec) => { const f = filesOf(root, 0, name).record; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ name, log: filesOf(root, 0, name).log, checkout: root, slot: 0, ...rec })); };

test('serve: a record whose pid now belongs to another process is dropped and the server started; stop never kills it', async (t) => {
  const port = await freePort();
  const root = repo({ worktree: { ports: { web: { base: port } } }, ui: { playgrounds: [{ name: 'web', url: 'http://localhost:{port}/', start: `${node} srv.mjs {port} web` }] } });
  write(root, 'srv.mjs', SERVER);
  const other = stranger();
  try {
    await new Promise((r) => setTimeout(r, 200));
    if (!startOf(other.pid)) t.skip('no process start time on this system');
    else {
      fakeRecord(root, 'web', { pid: other.pid, boot: bootTime(), procStart: 'not-its-start' });
      const r = serve(root, 'web');
      assert.equal(r.code, 0, r.stdout + r.stderr);
      assert.equal(r.json.results[0].state, 'started', 'not waited on as if it were the server');
      assert.notEqual(r.json.results[0].pid, other.pid);
      assert.equal(JSON.parse(await get(port)).mode, 'web');
      assert.equal(serve(root, 'stop', 'web').json.results[0].state, 'stopped');
    }
    // Same start time but another boot, and another start time in this boot: both refused, the process left alone.
    for (const rec of [{ pid: other.pid, boot: bootTime() - 86400000, procStart: startOf(other.pid) }, ...(startOf(other.pid) ? [{ pid: other.pid, boot: bootTime(), procStart: 'not-its-start' }] : [])]) {
      fakeRecord(root, 'web', rec);
      const st = serve(root, 'status');
      assert.equal(st.json.results[0].pid, null, 'status does not claim it');
      const s = serve(root, 'stop', 'web').json.results[0];
      assert.equal(s.state, 'refused');
      assert.match(s.note, /not the process serve\.mjs started/);
      assert.ok(alive(other.pid), 'the other process still runs');
      assert.equal(fs.existsSync(filesOf(root, 0, 'web').record), false, 'its record dropped');
    }
  } finally { other.kill(); serve(root, 'stop', '--all'); }
});

test('serve: one deadline for the whole call; what is still starting is left running and picked up by the next call', async () => {
  const [web, api] = [await freePort(), await freePort()];
  const root = repo({
    worktree: { ports: { web: { base: web }, api: { base: api } } },
    ui: { playgrounds: [{ name: 'web', url: 'http://localhost:{port}/', start: `${node} srv.mjs {port} web`, needs: ['api'] }], services: [{ name: 'api', start: `${node} srv.mjs {port} never` }] },
  });
  write(root, 'srv.mjs', SERVER);
  try {
    const t0 = Date.now();
    const r = serve(root, '--timeout', '2');
    assert.ok(Date.now() - t0 < 8000, `returned after ${Date.now() - t0} ms`);
    assert.equal(r.code, 3, r.stdout + r.stderr);
    const by = Object.fromEntries(r.json.results.map((x) => [x.name, x]));
    assert.equal(by.api.state, 'starting');
    assert.ok(alive(by.api.pid), 'left running');
    assert.equal(by.web.state, 'waiting');
    assert.match(by.web.note, /needs api, still starting/);
    const again = serve(root, 'api', '--timeout', '1');
    assert.equal(again.code, 3);
    assert.equal(again.json.results[0].state, 'starting');
    assert.equal(again.json.results[0].pid, by.api.pid, 'the same process, not a second one');
    assert.match(again.json.results[0].note, /started earlier, still starting/);
  } finally { serve(root, 'stop', '--all'); }
});

test('serve: records and logs of a worktree go to the repository\'s common git folder', () => {
  const root = repo({});
  const wt = path.join(tmp(), 'wt');
  git(root, 'worktree', 'add', '-q', '-b', 'feature', wt);
  assert.equal(stateDir(wt), stateDir(root));
  assert.equal(stateDir(root), path.join(fs.realpathSync(path.join(root, '.git')), 'zero-friction', 'serve'));
});

test('serve units: ports filled per service, Storybook from its start, needs in waves, loops refused', () => {
  const ports = { storybook: 6100, app: 6101, api: 3001, play: 4201 };
  const units = unitsOf({ ui: {
    storybookUrl: 'http://localhost:{port}', storybookStart: 'nx run ui:storybook --port {port}',
    playgrounds: [{ name: 'play', url: 'http://localhost:{port}/', start: 'nx run play:serve', needs: ['api'] }],
    services: [{ name: 'api', start: 'gradle bootRun', ready: '/actuator/health', env: { SERVER_PORT: '{port}', PROFILE: 'memory' } }, { name: 'db', start: 'x', port: 'nope' }],
  } }, ports);
  assert.deepEqual(defaultNames(units), ['play', 'storybook']);
  assert.equal(units.get('storybook').start, 'nx run ui:storybook --port 6100');
  assert.equal(units.get('api').health, 'http://localhost:3001/actuator/health');
  assert.deepEqual(units.get('api').env, { SERVER_PORT: '3001', PROFILE: 'memory' });
  assert.equal(units.get('api').ownPort, true, 'the port reaches it through env');
  assert.equal(units.get('play').ownPort, false, 'a start with no {port} is named in the output');
  assert.match(units.get('db').error, /no port named "nope"/);
  assert.deepEqual(waves(units, ['play', 'storybook']).map((w) => w.map((u) => u.name)), [['api', 'storybook'], ['play']]);
  const loop = unitsOf({ ui: { services: [{ name: 'a', start: 'x', needs: ['b'] }, { name: 'b', start: 'x', needs: ['a'] }] } }, { a: 1, b: 2 });
  assert.throws(() => waves(loop, ['a']), /needs loop/);
  const text = unitsOf({ ui: { services: [{ name: 'a', start: 'x', ready: 'Started Application' }] } }, { a: 1 });
  assert.equal(text.get('a').readyText, 'Started Application');
});

test('config validate: needs that name nothing and names used twice', () => {
  const root = repo({ ui: { playgrounds: [{ name: 'web', needs: ['api', 'ghost'] }], services: [{ name: 'api', start: 'x' }, { name: 'web', start: 'y' }] } });
  const r = run('config/config.mjs', { cwd: root, args: ['validate', '--json'] });
  assert.deepEqual(r.json.errors, []);
  assert.ok(r.json.warnings.some((w) => /web needs "ghost"/.test(w)), r.stdout);
  assert.ok(r.json.warnings.some((w) => /"web" names more than one/.test(w)), r.stdout);
  assert.ok(!r.json.warnings.some((w) => /needs "api"/.test(w)));
});

test('serve: a start with no {port} is looked for on its URL\'s port, and a server already answering is never started again', async () => {
  const [fixed, slotPort, health, api] = [await freePort(), await freePort(), await freePort(), await freePort()];
  const root = repo({
    worktree: { ports: { storybook: { base: slotPort }, api: { base: api } } },
    ui: { storybookUrl: `http://localhost:${fixed}`, storybookStart: `${node} srv.mjs ${fixed} sb`, services: [{ name: 'api', start: `${node} srv.mjs {port} api`, ready: `http://127.0.0.1:${health}/` }] },
  });
  write(root, 'srv.mjs', SERVER);
  const units = unitsOf(JSON.parse(fs.readFileSync(path.join(root, '.zero-friction/config.json'), 'utf8')), { storybook: slotPort, api });
  assert.deepEqual([units.get('storybook').port, units.get('storybook').slotPort], [fixed, slotPort], 'the URL\'s port, not the slot\'s it never gets');
  // Servers of their own process: the test's own would not answer while the script runs in spawnSync.
  const own = spawn(process.execPath, ['srv.mjs', String(fixed), 'mine'], { cwd: root, stdio: 'ignore' });
  const up = spawn(process.execPath, ['srv.mjs', String(health), 'health'], { cwd: root, stdio: 'ignore' });
  try {
    while (!(await get(fixed)) || !(await get(health))) await new Promise((r) => setTimeout(r, 100));
    const st = serve(root, 'status');
    assert.equal(st.json.results.find((x) => x.name === 'storybook').up, true, 'up while its URL\'s port listens');
    const r = serve(root, 'storybook', 'api');
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.deepEqual(Object.fromEntries(r.json.results.map((x) => [x.name, x.state])), { storybook: 'reused', api: 'reused' }, 'no second server, taken for a new one because the old one answers');
    assert.equal(await get(api), null, 'nothing was started on the api\'s own port');
  } finally { own.kill(); up.kill(); serve(root, 'stop', '--all'); }
});

test('serve: a process is its own on Linux by the boot\'s id, whatever the clock says; old records still go by the clock', { skip: process.platform !== 'linux' && 'boot id is Linux only' }, async () => {
  const { ownership, bootId: idOf, identity } = await import('../../scripts/ui/serve/process.mjs');
  const id = idOf();
  assert.match(id, /^[\w-]{8,}$/);
  assert.equal(identity(process.pid).bootId, id, 'recorded with each start');
  const rec = { pid: process.pid, procStart: startOf(process.pid) };
  const drift = bootTime() - 8 * 60000;
  assert.equal(ownership({ ...rec, boot: drift, bootId: id }), 'own', 'WSL\'s clock 8 minutes off the uptime');
  assert.equal(ownership({ ...rec, boot: bootTime(), bootId: 'another-boot' }), 'other', 'another boot');
  assert.equal(ownership({ ...rec, boot: bootTime(), bootId: id, procStart: 'ticks:1' }), 'other', 'another start in this boot');
  assert.equal(ownership({ ...rec, boot: bootTime() }), 'own', 'an old record without the id');
  assert.equal(ownership({ ...rec, boot: drift }), 'other', 'an old record is still held to the clock');
  assert.equal(ownership({ ...rec, boot: drift, bootId: id }, { id: null }), 'other', 'no id to read now: the clock');
});

test('serve restart: stops its own process and starts it again; leaves one it did not start; names checked first', async () => {
  const [web, other] = [await freePort(), await freePort()];
  const root = repo({ worktree: { ports: { web: { base: web }, other: { base: other } } }, ui: { playgrounds: [{ name: 'web', url: 'http://localhost:{port}/', start: `${node} srv.mjs {port} web` }, { name: 'other', url: 'http://localhost:{port}/', start: `${node} srv.mjs {port} other` }] } });
  write(root, 'srv.mjs', SERVER);
  const mine = spawn(process.execPath, ['srv.mjs', String(other), 'mine'], { cwd: root, stdio: 'ignore' });
  try {
    while (!(await get(other))) await new Promise((r) => setTimeout(r, 100));
    const first = serve(root, 'web').json.results[0];
    const r = serve(root, 'restart', 'web');
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(r.json.results[0].state, 'started');
    assert.notEqual(r.json.results[0].pid, first.pid);
    assert.match(r.json.results[0].note, /restarted/);
    assert.equal(running(first.pid), false, 'the old process ended');
    assert.equal(JSON.parse(await get(web)).mode, 'web');
    const left = serve(root, 'restart', 'other').json.results[0];
    assert.deepEqual([left.state, JSON.parse(await get(other)).mode], ['reused', 'mine']);
    assert.match(left.note, /not started by serve\.mjs, so not stopped/);
    const all = serve(root, 'restart', '--all');
    assert.deepEqual(all.json.results.map((x) => [x.name, x.state]), [['web', 'started']], 'every unit it recorded');
    const unknown = run('ui/serve.mjs', { cwd: root, args: ['restart', 'web', 'nope'] });
    assert.equal(unknown.code, 2);
    assert.ok(serve(root, 'status').json.results.find((x) => x.name === 'web').pid, 'nothing stopped for a name the config does not have');
    assert.equal(run('ui/serve.mjs', { cwd: root, args: ['restart'] }).code, 2, 'a name or --all');
  } finally { mine.kill(); serve(root, 'stop', '--all'); }
});

test('serve: in a worktree, the note on a start without {port} says what to change, once per start command', async () => {
  const { serve: start, stop, status } = await import('../../scripts/ui/serve.mjs');
  const [fixed, slotPort] = [await freePort(), await freePort()];
  const root = repo({});
  write(root, 'srv.mjs', SERVER);
  const config = (cmd) => ({ ui: { playgrounds: [{ name: 'web', url: `http://localhost:${fixed}/`, start: cmd }] } });
  const ports = { app: slotPort };
  const one = `${node} srv.mjs ${fixed} web`;
  try {
    const down = (await status({ root, config: config(one), slot: 1, ports })).results[0];
    assert.match(down.note, new RegExp(`default port \\(${fixed}, from its URL\\) instead of this worktree's ${slotPort}.*--port=\\{port\\}.*ui\\.playgrounds\\[\\]\\.start`));
    const a = (await start({ root, config: config(one), slot: 1, ports, timeoutMs: 20000 })).results[0];
    assert.equal(a.state, 'started');
    assert.match(a.note, /never passes \{port\}/, 'said at its first start');
    assert.equal((await status({ root, config: config(one), slot: 1, ports })).results[0].note, undefined, 'not while it is up');
    await stop({ root, slot: 1, names: ['web'] });
    const b = (await start({ root, config: config(one), slot: 1, ports, timeoutMs: 20000 })).results[0];
    assert.deepEqual([b.state, b.note], ['started', ''], 'not again for the same command');
    await stop({ root, slot: 1, names: ['web'] });
    const c = (await start({ root, config: config(`${one} again`), slot: 1, ports, timeoutMs: 20000 })).results[0];
    assert.match(c.note, /never passes \{port\}/, 'a new command is said once more');
  } finally { await stop({ root, slot: 1, all: true }); }
});

test('serve: in a worktree, a server on a start\'s default port is said to be another checkout\'s, with the {port} fix', async () => {
  const { serve: start, stop } = await import('../../scripts/ui/serve.mjs');
  const [fixed, slotPort] = [await freePort(), await freePort()];
  const root = repo({});
  write(root, 'srv.mjs', SERVER);
  const config = { ui: { playgrounds: [{ name: 'web', url: `http://localhost:${fixed}/`, start: `${node} srv.mjs ${fixed} web` }] } };
  const main = spawn(process.execPath, ['srv.mjs', String(fixed), 'main'], { cwd: root, stdio: 'ignore' });
  try {
    while (!(await get(fixed))) await new Promise((r) => setTimeout(r, 100));
    const r = (await start({ root, config, slot: 1, ports: { app: slotPort }, timeoutMs: 20000 })).results[0];
    assert.equal(r.state, 'reused');
    assert.match(r.note, new RegExp(`another checkout's server .* port ${fixed}.*--port=\\{port\\}`));
    const home = (await start({ root, config, slot: 0, ports: { app: slotPort }, timeoutMs: 20000 })).results[0];
    assert.equal(home.note, 'not started by serve.mjs: left as it is', 'the main checkout keeps the plain note');
  } finally { main.kill(); await stop({ root, slot: 1, all: true }); }
});

test('serve restart: a child that outlived its process and still holds the port is reported, not taken as the new start', { skip: process.platform === 'win32' && 'process groups' }, async () => {
  const { serve: start, restart, stop } = await import('../../scripts/ui/serve.mjs');
  const port = await freePort();
  const root = repo({});
  write(root, 'srv.mjs', SERVER);
  write(root, 'orphan.mjs', `import { spawn } from 'node:child_process'; import fs from 'node:fs';
const c = spawn(process.execPath, ['srv.mjs', process.argv[2], 'child'], { detached: true, stdio: 'ignore' }); c.unref();
fs.writeFileSync('child.pid', String(c.pid)); setInterval(() => {}, 1000);
`);
  const config = { ui: { playgrounds: [{ name: 'web', url: 'http://localhost:{port}/', start: `${node} orphan.mjs {port}` }] } };
  const ports = { web: port };
  try {
    const first = (await start({ root, config, slot: 0, ports, timeoutMs: 20000 })).results[0];
    assert.equal(first.state, 'started', JSON.stringify(first));
    const r = await restart({ root, config, slot: 0, ports, names: ['web'], timeoutMs: 20000, freeWaitMs: 1000 });
    assert.equal(r.ok, false);
    assert.equal(r.results[0].state, 'failed');
    assert.match(r.results[0].note, new RegExp(`port ${port} was still taken 1 s later`));
  } finally {
    try { process.kill(Number(fs.readFileSync(path.join(root, 'child.pid'), 'utf8'))); } catch {}
    await stop({ root, slot: 0, all: true });
  }
});
