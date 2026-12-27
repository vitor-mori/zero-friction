// The process and git helpers in scripts/lib/run.mjs and what is built on them: names with accents, large outputs,
// arguments that pass no shell, brace globs, the worktree sweep, slots taken at the same time, Windows line ends,
// a start point without the network, .worktreeinclude listings, the remove guard and the trust file's permissions.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { tmp, write, git, repo, run } from './helpers.mjs';

const wt = (cwd, ...args) => run('worktree/wt.mjs', { args, cwd });
const NAME = 'documentação.md';

test('names with accents are read as they are, so work that is only on its branch never reads as landed', async () => {
  const { changedFiles } = await import('../../scripts/lib/run.mjs');
  const { worktreeWork } = await import('../../scripts/lib/worktrees.mjs');
  const root = repo();
  const open = wt(root, 'create', 'acc').stdout.trim();
  write(open, NAME, 'texto\n'); git(open, 'add', '-A'); git(open, 'commit', '-q', '-m', 'doc');
  assert.deepEqual(changedFiles(open, 'main'), [NAME]);
  const w = worktreeWork(root, open, {});
  assert.equal(w.kind, 'open', JSON.stringify(w));
  const r = wt(root, 'finish', 'acc', '--json');
  assert.equal(r.json[0].done, 'kept', r.stdout);
  assert.ok(fs.existsSync(open)); assert.notEqual(git(root, 'branch', '--list', 'acc'), '', 'the branch with the only copy of the work stays');
  // The same content in main: now it has landed, and finish takes it with its branch.
  write(root, NAME, 'texto\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'squash');
  assert.equal(worktreeWork(root, open, {}).kind, 'landed');
  const done = wt(root, 'finish', 'acc', '--json');
  assert.equal(done.json[0].done, 'removed', done.stdout);
  assert.equal(git(root, 'branch', '--list', 'acc'), '');
});

test('outputs over 1 MB do not fail the command', async () => {
  const { sh, tryGit } = await import('../../scripts/lib/run.mjs');
  const r = sh(`"${process.execPath}" -e "process.stdout.write('x'.repeat(3000000))"`, process.cwd());
  assert.equal(r.ok, true, r.output.slice(-200)); assert.equal(r.output.length, 3000000);
  const root = repo();
  write(root, 'big.txt', 'y'.repeat(2000000)); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'big');
  assert.equal(tryGit(['show', 'HEAD:big.txt'], root).length, 2000000);
});

test('arguments reach the program as written: no shell on POSIX, quoted for cmd.exe on Windows', async () => {
  const { spawnCmd, commandFor, quoteCmdArg, findOnPath } = await import('../../scripts/lib/run.mjs');
  const odd = ['a b', 'x&y', 'p|q', '>z', '^w', 'say "hi"', '%PATH%', 'back\\slash\\'];
  if (process.platform !== 'win32') {
    const r = spawnCmd(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', ...odd], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(r.stdout), odd);
  }
  // The quoting rules, checked as text (they run for real only on Windows).
  assert.equal(quoteCmdArg('a b', false), '^"a^ b^"');
  assert.equal(quoteCmdArg('x&y', false), '^"x^&y^"');
  assert.equal(quoteCmdArg('say "hi"', false), '^"say^ \\^"hi\\^"^"');
  assert.equal(quoteCmdArg('end\\', false), '^"end\\\\^"');
  assert.equal(quoteCmdArg('a&b'), '^^^"a^^^&b^^^"', 'twice for a batch file that passes %* on');
  assert.throws(() => quoteCmdArg('two\nlines'), /line break/);
  const bin = tmp('zf-bin-');
  write(bin, 'tool.cmd', '@echo off\n'); write(bin, 'native.exe', '');
  const env = { PATH: bin, PATHEXT: '.COM;.EXE;.BAT;.CMD', ComSpec: 'C:\\Windows\\system32\\cmd.exe' };
  assert.equal(findOnPath('tool', env, 'win32'), path.join(bin, 'tool.cmd'));
  const shim = commandFor('tool', ['a b', 'x&y'], { env, platform: 'win32' });
  assert.equal(shim.command, env.ComSpec);
  assert.deepEqual(shim.args.slice(0, 3), ['/d', '/s', '/c']);
  assert.equal(shim.args[3], `"${quoteCmdArg(path.join(bin, 'tool.cmd'), false)} ${quoteCmdArg('a b')} ${quoteCmdArg('x&y')}"`);
  assert.equal(shim.options.windowsVerbatimArguments, true);
  const exe = commandFor('native', ['a b'], { env, platform: 'win32' });
  assert.deepEqual(exe, { command: path.join(bin, 'native.exe'), args: ['a b'], options: {} }, 'an .exe starts directly; Node quotes for it');
  assert.deepEqual(commandFor('tool', ['a b'], { env, platform: 'linux' }), { command: 'tool', args: ['a b'], options: {} });
});

test('brace alternatives may hold wildcards and nested braces', async () => {
  const { matches, globToRegExp } = await import('../../scripts/lib/glob.mjs');
  assert.doesNotThrow(() => globToRegExp('**/{*.spec,*.test}.ts'));
  assert.ok(matches('**/{*.spec,*.test}.ts', 'src/app/a.spec.ts'));
  assert.ok(matches('**/{*.spec,*.test}.ts', 'b.test.ts'));
  assert.ok(!matches('**/{*.spec,*.test}.ts', 'src/a.ts'));
  assert.ok(matches('src/{app,lib/{a,b}}/*.ts', 'src/lib/b/x.ts'));
  assert.ok(!matches('src/{app,lib/{a,b}}/*.ts', 'src/lib/c/x.ts'));
  assert.ok(matches('{a,b', '{a,b'), 'an unclosed brace is a plain character');
});

test('the sweep counts git\'s own files as use, and leaves work that is only on its branch', async () => {
  const { sweepWorktrees, lastTouched } = await import('../../scripts/lib/worktrees.mjs');
  const root = repo();
  const past = (Date.now() - 8 * 3600e3) / 1000;
  const age = (w, { gitFiles = true } = {}) => {
    fs.utimesSync(path.join(w, '.zf-slot'), past, past); fs.utimesSync(w, past, past);
    if (!gitFiles) return;
    const gitdir = git(w, 'rev-parse', '--absolute-git-dir');
    for (const f of ['logs/HEAD', 'HEAD', 'index']) if (fs.existsSync(path.join(gitdir, f))) fs.utimesSync(path.join(gitdir, f), past, past);
  };
  const used = wt(root, 'create', 'used').stdout.trim();
  write(used, 'src/deep/a.txt', 'a\n'); git(used, 'add', '-A'); git(used, 'commit', '-q', '-m', 'a');
  git(used, 'checkout', '-q', 'main', '--', '.'); git(used, 'reset', '-q', '--hard', 'HEAD~1');
  age(used, { gitFiles: false });
  assert.ok(Date.now() - lastTouched(used) < 3600e3, 'the commit and reset count as use');
  const open = wt(root, 'create', 'open').stdout.trim();
  write(open, 'o.txt', 'o\n'); git(open, 'add', '-A'); git(open, 'commit', '-q', '-m', 'o');
  age(open);
  const idle = wt(root, 'create', 'idle').stdout.trim();
  age(idle);
  assert.deepEqual(sweepWorktrees(root, Date.now(), 6, {}), ['idle']);
  assert.ok(fs.existsSync(used), 'used today'); assert.ok(fs.existsSync(open), 'its commit is on no other branch');
});

test('worktrees given slots at the same time get different ones', async () => {
  const root = repo();
  const wts = [];
  for (let i = 0; i < 6; i++) { const p = path.join(root, '.claude', 'worktrees', `w${i}`); git(root, 'worktree', 'add', '-q', '-b', `w${i}`, p); wts.push(p); }
  const script = path.join(tmp('zf-slot-'), 'slot.mjs');
  const lib = new URL('../../scripts/lib/worktrees.mjs', import.meta.url).href;
  fs.writeFileSync(script, `const { writeSlot } = await import(${JSON.stringify(lib)});\nconst at = Number(process.argv[3]);\nwhile (Date.now() < at) {}\nprocess.stdout.write(String(writeSlot(${JSON.stringify(root)}, process.argv[2], {}).slot));\n`);
  const at = Date.now() + 1500;
  const slots = await Promise.all(wts.map((w) => new Promise((resolve) => {
    const p = spawn(process.execPath, [script, w, String(at)], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.on('exit', () => resolve(Number(out)));
  })));
  assert.equal(new Set(slots).size, wts.length, `slots ${slots.join(', ')}`);
});

test('plans and block files with Windows line ends read like any other', async () => {
  const { parseFields, readDelivery } = await import('../../scripts/lib/delivery.mjs');
  const { mergeStates } = await import('../../scripts/delivery/merge-block-states.mjs');
  const crlf = (s) => s.replace(/\n/g, '\r\n');
  assert.deepEqual(parseFields(crlf('Status: done\nSummary: one\n  two\n')), { Status: 'done', Summary: 'one\ntwo' });
  const dir = path.join(tmp('zf-crlf-'), 'D-1');
  write(dir, 'plan.md', crlf('# D-1 Title\n\nSpecs: a, b\n\n- [x] one\n- [ ] two\n\n## State\n\nSummary: x\nLimits: no device\n'));
  write(dir, 'b1.md', crlf('# Block: b1\n\nStatus: done\nSummary: did it\nPending decisions: none\nNext step: -\n'));
  write(dir, 'b2.md', crlf('# Block: b2\n\nStatus: needs-decision\nSummary: half\nPending decisions: which name\nNext step: ask\n'));
  const d = readDelivery(dir);
  assert.equal(d.title, 'Title'); assert.deepEqual(d.specs, ['a', 'b']);
  assert.deepEqual(d.blocks.map((b) => b.status), ['done', 'needs-decision']);
  assert.deepEqual(d.pending, [{ block: 'b2', text: 'which name' }]);
  mergeStates(dir);
  const plan = fs.readFileSync(path.join(dir, 'plan.md'), 'utf8');
  assert.ok(!/[^\r]\n/.test(plan), 'written back with the line ends it had');
  assert.match(plan, /Limits: no device\r\n/);
  assert.equal(readDelivery(dir).state['Summary'], 'b1 (done): did it b2 (needs-decision): half');
});

test('a published branch whose fetch fails starts from the last fetched copy, not from HEAD', async () => {
  const { startPoint } = await import('../../scripts/lib/worktree-create.mjs');
  const root = repo();
  const bare = path.join(tmp('zf-remote-'), 'r.git');
  git(root, 'init', '-q', '--bare', bare); git(root, 'remote', 'add', 'origin', bare);
  git(root, 'checkout', '-q', '-b', 'issue'); write(root, 'i.txt', 'i\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'i');
  git(root, 'push', '-q', 'origin', 'issue', 'main'); git(root, 'checkout', '-q', 'main'); git(root, 'branch', '-q', '-D', 'issue');
  git(root, 'fetch', '-q', 'origin');
  const sha = git(root, 'rev-parse', 'origin/issue');
  const offline = (args) => (args[0] === 'ls-remote' ? `${sha}\trefs/heads/issue` : null);
  const s = startPoint(root, 'issue', {}, offline);
  assert.equal(s.ref, 'origin/issue'); assert.equal(s.upstream, 'origin/issue'); assert.equal(s.resume, true);
  assert.match(s.note, /could not fetch origin\/issue; started from the copy of the last fetch/);
  const fresh = startPoint(root, 'new-one', {}, (args) => (args[0] === 'ls-remote' ? '' : null));
  assert.equal(fresh.ref, 'origin/main', 'the default branch too');
  git(root, 'update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal(startPoint(root, 'new-one', {}, (args) => (args[0] === 'ls-remote' ? '' : null)).ref, 'HEAD', 'no copy at all: HEAD');
});

test('.worktreeinclude patterns become pathspecs, so git lists only what they name', async () => {
  const { includePathspecs, includedFiles } = await import('../../scripts/lib/worktree-create.mjs');
  assert.deepEqual(includePathspecs(['.env', '/config/local.json', 'secrets/', 'apps/*/.env.local']), [
    ':(glob)**/.env', ':(glob)**/.env/**', ':(glob)config/local.json', ':(glob)config/local.json/**',
    ':(glob)**/secrets', ':(glob)**/secrets/**', ':(glob)apps/*/.env.local', ':(glob)apps/*/.env.local/**',
  ]);
  assert.deepEqual(includePathspecs(['*.{a,b}']), ['.'], 'what git\'s globs cannot say asks for everything');
  const root = repo();
  write(root, '.gitignore', '.env\ndist/\nsecrets/\nconfig/local.json\n');
  write(root, '.worktreeinclude', '# copied\r\n.env\r\nsecrets/\r\n/config/local.json\r\n');
  write(root, '.env', 'A\n'); write(root, 'apps/web/.env', 'B\n'); write(root, 'secrets/key.txt', 'k\n'); write(root, 'config/local.json', '{}');
  for (let i = 0; i < 50; i++) write(root, `dist/chunk-${i}.js`, '');
  write(root, 'dist/.env', 'C\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'ignore');
  assert.deepEqual(includedFiles(root).sort(), ['.env', 'apps/web/.env', 'config/local.json', 'dist/.env', 'secrets/key.txt']);
});

test('remove refuses the worktree it runs in, and move and find compare paths as the file system does', () => {
  const root = repo();
  const here = wt(root, 'create', 'here').stdout.trim();
  const r = wt(here, 'remove', 'here');
  assert.equal(r.code, 1); assert.match(r.stderr, /the worktree this command runs in/);
  assert.ok(fs.existsSync(here));
  assert.equal(wt(root, 'path', `${here}${path.sep}`).stdout.trim(), here, 'a trailing separator names the same worktree');
  assert.equal(wt(root, 'move', 'here', '--to', `${here}${path.sep}`, '--json').json.moved, false);
  assert.equal(wt(root, 'remove', 'here').code, 0);
});

test('one samePath, one worktree list and one common folder for every caller', async () => {
  const paths = await import('../../scripts/lib/worktree-paths.mjs');
  const scope = await import('../../scripts/lib/plugin-scope.mjs');
  const { gitCommonDir } = await import('../../scripts/lib/run.mjs');
  assert.equal(scope.samePath, paths.samePath);
  assert.ok(paths.samePath('C:\\Dev\\Repo\\', 'c:/dev/repo', 'win32'));
  assert.ok(!paths.samePath('/a/Repo', '/a/repo', 'linux'));
  assert.ok(!paths.samePath('', '/a', 'linux'));
  const root = repo();
  const w = wt(root, 'create', 'one').stdout.trim();
  git(root, 'worktree', 'lock', '--reason', 'agent at work', w);
  const entries = paths.listWorktreeEntries(w);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].path, root); assert.equal(entries[0].branch, 'main');
  assert.equal(entries[1].path, w); assert.equal(entries[1].branch, 'one'); assert.equal(entries[1].locked, 'agent at work');
  assert.match(entries[1].head, /^[0-9a-f]{40}$/);
  assert.equal(gitCommonDir(w), path.join(root, '.git'));
  assert.equal(paths.worktreeGitDir(w), path.join(root, '.git', 'worktrees', 'one'));
});

test('carrying trust keeps the permissions of Claude Code\'s user file', { skip: process.platform === 'win32' && 'POSIX permissions' }, async () => {
  const { copyTrust, moveTrust } = await import('../../scripts/lib/claude-trust.mjs');
  const file = path.join(tmp('zf-trust-'), '.claude.json');
  fs.writeFileSync(file, JSON.stringify({ other: 1, projects: { '/repo': { hasTrustDialogAccepted: true, x: 1 } } }), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  assert.equal(copyTrust(['/repo'], '/wt', { file, platform: 'linux' }), 'copied');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(moveTrust('/wt', '/wt2', { file, platform: 'linux' }), 'moved');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(data.projects).sort(), ['/repo', '/wt2']);
  assert.equal(data.other, 1);
  assert.ok(!fs.readdirSync(path.dirname(file)).some((f) => f.includes('.zf-')), 'no temporary file left');
});
