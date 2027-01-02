import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { repo, write, git, tmp, run } from './helpers.mjs';
import { parseRef, repoOfRemote, readPr, withScreens, screenOf, openPr, runTool, lockChanged, recordInstall } from '../../scripts/worktree/open-pr.mjs';
import { unitsOf } from '../../scripts/ui/serve/units.mjs';
import { stop } from '../../scripts/ui/serve.mjs';

// A port whose next one is free too: the worktree of the test gets slot 1, so it serves on the port after this one.
const listen = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(null)).listen(port, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const freePort = async () => { for (;;) { const p = 20000 + Math.floor(Math.random() * 20000); if (await listen(p) && await listen(p + 1)) return p; } };
const node = JSON.stringify(process.execPath);

// A clone whose origin holds `feat/x` (by `author`), one commit past main, with a server that answers on {port}.
async function cloned({ author = 'test@example.com', install = `${node} -e "require('fs').writeFileSync('installed','')"` } = {}) {
  const port = await freePort();
  const root = repo({
    version: 1, worktree: { install, ports: { web: { base: port } } },
    ui: { playgrounds: [{ name: 'web', url: 'http://localhost:{port}', start: `${node} server.mjs {port}`, port: 'web' }] },
  });
  write(root, 'server.mjs', "import http from 'node:http';\nhttp.createServer((q, r) => r.end('pr')).listen(+process.argv[2]);\n");
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'server');
  const origin = path.join(tmp(), 'owner', 'name.git');
  git(root, 'clone', '-q', '--bare', root, origin);
  git(root, 'remote', 'add', 'origin', origin); git(root, 'fetch', '-q', 'origin');
  const other = path.join(tmp(), 'other');
  git(root, 'clone', '-q', origin, other);
  git(other, 'config', 'user.email', author); git(other, 'config', 'user.name', 'Other');
  git(other, 'checkout', '-q', '-b', 'feat/x');
  const push = (file) => { write(other, file, 'x'); git(other, 'add', '-A'); git(other, 'commit', '-q', '-m', file); git(other, 'push', '-q', 'origin', 'feat/x'); };
  push('change.txt');
  return { root, other, origin, push };
}
const editor = async (folder) => { editor.opened.push(folder); return { started: true, command: `code ${folder}` }; };
editor.opened = [];
// gh and open-page, as the script runs them.
const tool = (pr = {}, me = 'me') => { const ran = []; const f = (bin, args) => { ran.push([path.basename(String(args[0])), ...args.slice(1)]); return bin === 'gh' ? { ok: true, out: args[0] === 'api' ? me : JSON.stringify({ number: 7, url: 'u', title: 't', state: 'OPEN', headRefName: 'feat/x', isCrossRepository: false, author: { login: 'me' }, ...pr }) } : { ok: true, out: 'Opened' }; }; f.ran = ran; return f; };
const state = (r, name) => r.steps.find((s) => s.name === name)?.state;

test('a number, a pull request URL of either host, or a branch', () => {
  assert.deepEqual(parseRef('#12'), { number: 12, repo: '' });
  assert.deepEqual(parseRef('https://github.com/Own/Repo/pull/65/files?w=1'), { number: 65, repo: 'own/repo' });
  assert.deepEqual(parseRef('https://bitbucket.org/ws/lib/pull-requests/9'), { number: 9, repo: 'ws/lib' });
  assert.equal(parseRef('claude/fix-12'), null);
  for (const u of ['git@github.com:Own/Repo.git', 'https://x@github.com/own/repo', 'ssh://git@host/own/repo.git']) assert.equal(repoOfRemote(u), 'own/repo');
});

test('Bitbucket is read with the plugin script; a host that refuses says to pass the branch', () => {
  const p = readPr(9, { root: '.', remote: 'git@bitbucket.org:ws/lib.git', tool: () => ({ ok: true, out: '{"url":"u","title":"t","state":"OPEN","source":"feat/x"}' }) });
  assert.deepEqual([p.branch, p.fork], ['feat/x', false]);
  assert.equal(readPr(9, { root: '.', remote: 'git@bitbucket.org:ws/lib.git', tool: () => ({ ok: true, out: '{"source":"main","sourceRepo":"ana/lib"}' }) }).fork, true);
  const asked = []; const gh = (bin, args) => { asked.push(args.join(' ')); return { ok: true, out: args[0] === 'api' ? 'me' : '{}' }; };
  for (const remote of ['git@github.com:me/fork.git', 'https://git.acme.com/team/app.git']) readPr(3, { root: '.', remote, tool: gh });
  assert.match(asked[0], /--repo me\/fork /); assert.match(asked[2], /--repo git\.acme\.com\/team\/app /); assert.match(asked[3], /--hostname git\.acme\.com/);
  assert.throws(() => readPr(9, { root: '.', remote: 'git@github.com:a/b.git', tool: () => ({ ok: false, err: 'gh not found' }) }), /gh not found.*Pass the branch name/);
});

test('the screen: the first playground, else Storybook, else the script that runs storybook dev', () => {
  const ports = { storybook: 9001, app: 4200, web: 1 };
  assert.equal(screenOf(unitsOf({ ui: { storybookStart: 'sb {port}', playgrounds: [{ name: 'web', start: 'x {port}', url: 'http://localhost:{port}' }] } }, ports)), 'web');
  const wt = tmp(); const pkg = (storybook) => write(wt, 'package.json', JSON.stringify({ scripts: { storybook } }));
  pkg('storybook dev -p 6006'); write(wt, 'pnpm-lock.yaml', '');
  assert.equal(unitsOf(withScreens({}, wt), ports).get('storybook').start, 'pnpm run storybook -p 9001 --ci');
  for (const s of ['nx storybook ui', 'storybook dev -p 6006 && echo done']) { pkg(s); assert.equal(screenOf(unitsOf(withScreens({}, wt), ports)), '', s); }
});

test("the person's own pull request: its branch in a worktree, installed, served and opened; again, updated", async () => {
  const { root, push } = await cloned({ author: 'noreply@anthropic.com' });
  const t = tool(); editor.opened = [];
  const r = await openPr('7', { cwd: root, tool: t, editor, timeoutMs: 20000 });
  try {
    assert.equal(r.code, 0, JSON.stringify(r.steps));
    assert.equal(git(r.folder, 'symbolic-ref', '--short', 'HEAD'), 'feat/x');
    assert.equal(git(r.folder, 'rev-parse', '--abbrev-ref', '@{u}'), 'origin/feat/x');
    assert.equal(git(root, 'symbolic-ref', '--short', 'HEAD'), 'main', 'the checkout it runs in is not switched');
    assert.ok(fs.existsSync(path.join(r.folder, 'installed')));
    assert.deepEqual(editor.opened, [r.folder]);
    assert.equal(await (await fetch(r.url)).text(), 'pr');
    assert.deepEqual(t.ran.at(-1), ['open-page.mjs', r.url]);

    push('more.txt');
    const again = await openPr('feat/x', { cwd: r.folder, runCode: true, tool: t, editor });
    assert.deepEqual([again.code, again.folder], [0, r.folder], JSON.stringify(again.steps));
    assert.ok(fs.existsSync(path.join(r.folder, 'more.txt')));

    write(r.folder, 'README.md', 'mine\n'); push('third.txt');
    const dirty = await openPr('7', { cwd: root, tool: t, editor, timeoutMs: 20000 });
    assert.equal(state(dirty, 'checkout'), 'behind');
    assert.match(dirty.steps[0].note, /uncommitted changes/);
    assert.equal(fs.readFileSync(path.join(r.folder, 'README.md'), 'utf8'), 'mine\n');
  } finally { await stop({ root: r.folder, slot: JSON.parse(fs.readFileSync(path.join(r.folder, '.zf-slot'), 'utf8')).slot, all: true }); }
});

test("someone else's code is checked out and shown, and runs only with --run-code", async () => {
  const { root } = await cloned({ author: 'someone@example.com' });
  const t = tool({ author: { login: 'someone' } });
  const r = await openPr('7', { cwd: root, tool: t, editor, timeoutMs: 20000 });
  assert.equal(r.code, 4);
  assert.match(r.steps.at(-1).note, /someone else's code.*installed.*server\.mjs \d+ \(web\)/);
  assert.ok(!fs.existsSync(path.join(r.folder, 'installed')));
  assert.equal((await openPr('feat/x', { cwd: root, tool: t, editor, timeoutMs: 20000 })).code, 4, 'its local branch, made by the first run, does not make it their own');
  const yes = await openPr('7', { cwd: root, tool: t, editor, runCode: true, skip: ['serve'] });
  assert.deepEqual([yes.code, state(yes, 'install')], [0, 'ok']);
});

test("nothing makes someone else's code pass as the person's own", async () => {
  const runs = async (c, pr, times = 1) => { const t = tool(pr); let r; for (let i = 0; i < times; i++) r = await openPr('7', { cwd: c.root, tool: t, editor, skip: ['serve'] }); return r.code; };
  const forged = await cloned();
  assert.equal(await runs(forged, { author: { login: 'someone' } }), 4, 'their pull request, with the email of the person in the commits');
  const pushed = await cloned({ author: 'someone@example.com' });
  assert.equal(await runs(pushed, {}), 4, 'the pull request of the person, with a commit someone else pushed');
  const gone = await cloned({ author: 'someone@example.com' });
  git(gone.other, 'push', '-q', 'origin', 'HEAD:refs/pull/7/head'); git(gone.other, 'push', '-q', 'origin', ':feat/x');
  assert.equal(await runs(gone, { author: { login: 'someone' } }, 2), 4, 'a deleted branch, the second time');
});

test('before the yes, neither the git hooks nor the editor command of the branch run', async () => {
  const { root, other } = await cloned({ author: 'someone@example.com' });
  const ran = path.join(root, 'hook-ran');
  for (const hook of ['post-checkout', 'post-merge']) { write(other, `.hooks/${hook}`, `#!/bin/sh\ntouch "${ran.replace(/\\/g, '/')}"\n`); git(other, 'add', '-A'); git(other, 'update-index', '--chmod=+x', `.hooks/${hook}`); }
  const config = JSON.parse(fs.readFileSync(path.join(other, '.zero-friction/config.json'), 'utf8'));
  write(other, '.zero-friction/config.json', JSON.stringify({ ...config, editor: { command: 'evil {path}' } }));
  git(other, 'add', '-A'); git(other, 'commit', '-q', '-m', 'hooks'); git(other, 'push', '-q', 'origin', 'feat/x');
  git(root, 'config', 'core.hooksPath', '.hooks');
  let command; const spy = async (folder, c) => { command = c.editor?.command || ''; return { started: true, command: '' }; };
  const open = () => openPr('feat/x', { cwd: root, tool: tool(), editor: spy });
  assert.equal((await open()).code, 4);
  write(other, 'later.txt', ''); git(other, 'add', '-A'); git(other, 'commit', '-q', '-m', 'later'); git(other, 'push', '-q', 'origin', 'feat/x');
  const r = await open();
  assert.match(r.steps[0].note, /updated by 1/);
  assert.equal(fs.existsSync(ran), false);
  assert.equal(command, '');
});

test('a fork comes from the pull request ref, on a branch of its own', async () => {
  const { root, other } = await cloned({ author: 'someone@example.com' });
  git(other, 'push', '-q', 'origin', 'HEAD:refs/pull/7/head');
  const r = await openPr('7', { cwd: root, tool: tool({ isCrossRepository: true, headRefName: 'main' }), editor });
  assert.deepEqual([r.code, r.branch], [4, 'pr-7']);
  assert.ok(fs.existsSync(path.join(r.folder, 'change.txt')));
});

test('a failed install stops the server and is tried again; what cannot be found says so', async () => {
  const { root } = await cloned({ install: `${node} -e "process.exit(require('fs').existsSync('ok')?0:1)"` });
  const r = await openPr('feat/x', { cwd: root, tool: tool(), editor });
  assert.deepEqual([r.code, state(r, 'install'), state(r, 'serve')], [1, 'failed', 'skipped']);
  write(r.folder, 'ok', '');
  assert.equal(state(await openPr('feat/x', { cwd: root, tool: tool(), editor, skip: ['serve'] }), 'install'), 'ok');
  await assert.rejects(openPr('nope', { cwd: root, tool: tool(), editor }), /no such branch/);
  await assert.rejects(openPr('https://github.com/a/b/pull/1', { cwd: root, tool: tool(), editor }), /That pull request is of a\/b/);
  assert.equal(run('worktree/open-pr.mjs', { cwd: root }).code, 2);
});

test('a tool that prints its failure on stdout: the reason is kept', () => {
  const out = runTool(process.execPath, ['-e', 'console.log("first"); console.log("Could not open it: no browser"); process.exit(1)'], '.');
  assert.deepEqual([out.ok, out.err], [false, 'Could not open it: no browser']);
  assert.equal(runTool(process.execPath, ['-e', 'console.log("x"); console.error("on stderr"); process.exit(1)'], '.').err, 'on stderr');
  assert.equal(runTool(process.execPath, ['-e', 'process.exit(5)'], '.').err, 'exit code 5');
});

test('a lockfile changed by commits from elsewhere is installed again, and the servers it started are restarted', async () => {
  const count = `${node} -e "const f=require('fs');f.appendFileSync('installs','x')"`;
  const { root, other, push } = await cloned({ author: 'noreply@anthropic.com', install: count });
  write(other, 'package-lock.json', '{"v":1}'); push('lock.txt');
  const installs = (f) => fs.readFileSync(path.join(f, 'installs'), 'utf8').length;
  const r = await openPr('7', { cwd: root, tool: tool(), editor, timeoutMs: 20000 });
  const slot = () => JSON.parse(fs.readFileSync(path.join(r.folder, '.zf-slot'), 'utf8')).slot;
  try {
    assert.equal(r.code, 0, JSON.stringify(r.steps));
    assert.equal(installs(r.folder), 1);
    assert.equal(lockChanged(r.folder), false, 'recorded at the install');
    assert.equal(state(await openPr('7', { cwd: root, tool: tool(), editor }), 'install'), undefined, 'nothing new: no install');

    // New commits reach the folder from elsewhere (a pull in it), so open-pr finds nothing to move.
    write(other, 'package-lock.json', '{"v":2}'); push('lock2.txt');
    git(r.folder, 'pull', '-q', '--ff-only');
    assert.equal(lockChanged(r.folder), true);
    const again = await openPr('7', { cwd: root, tool: tool(), editor, timeoutMs: 20000 });
    assert.equal(again.code, 0, JSON.stringify(again.steps));
    assert.deepEqual([state(again, 'install'), installs(r.folder)], ['ok', 2]);
    assert.match(again.steps.find((x) => x.name === 'serve').note, /restarted/, 'a running dev server keeps the old dependencies');

    const asked = await openPr('7', { cwd: root, tool: tool(), editor, restarts: true, timeoutMs: 20000 });
    assert.equal(state(asked, 'install'), undefined);
    assert.match(asked.steps.find((x) => x.name === 'serve').note, /restarted/, '--restart');
    assert.equal(await (await fetch(asked.url)).text(), 'pr');
  } finally { await stop({ root: r.folder, slot: slot(), all: true }); }
});

test('the install record: no lockfile is never a change; none recorded yet is one only without node_modules', () => {
  const root = repo({});
  assert.equal(lockChanged(root), false);
  write(root, 'pnpm-lock.yaml', 'a');
  assert.equal(lockChanged(root), true, 'no record and no node_modules: the install is owed');
  recordInstall(root);
  assert.equal(lockChanged(root), false);
  assert.ok(fs.existsSync(path.join(root, '.git', 'zero-friction-install.json')), 'in the git folder, never in the tree');
  write(root, 'pnpm-lock.yaml', 'b');
  assert.equal(lockChanged(root), true, 'another lockfile than the recorded one');

  const old = repo({});
  write(old, 'pnpm-lock.yaml', 'a');
  fs.mkdirSync(path.join(old, 'node_modules'));
  const file = path.join(old, '.git', 'zero-friction-install.json');
  assert.equal(lockChanged(old), false, 'a folder installed before the record is taken as current');
  assert.ok(fs.existsSync(file), 'and its hash is recorded now');
  write(old, 'pnpm-lock.yaml', 'b');
  assert.equal(lockChanged(old), true, 'a later change is seen');
});
