// What the hooks and scripts may run, send, delete or reach: the review of 0.52.0 found each of these open.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { repo, write, run, git, tmp, PLUGIN } from './helpers.mjs';
import { readOnlyCommand, rewrite, answer } from '../../hooks/rtk-rewrite.mjs';
import { agentName } from '../../scripts/lib/hookio.mjs';
import { findProjectRoot } from '../../scripts/lib/config/root.mjs';
import { ignoredKept, removeWorktree } from '../../scripts/lib/worktrees/remove.mjs';
import { closePlan } from '../../scripts/delivery/close-plan.mjs';
import { bbqString } from '../../scripts/delivery/bitbucket.mjs';
import { shellQuoteFor } from '../../scripts/lib/run.mjs';
import { hookScript } from '../../scripts/commits/git-hook.mjs';
import { unlinkLink } from '../../scripts/checks/on-base.mjs';
import { fallbackStateDir } from '../../scripts/lib/hookio.mjs';
import { runChangedLines } from '../../scripts/checks/changed-lines.mjs';
import { scan } from '../../scripts/reuse/reuse-scan.mjs';
import { ownStart } from '../../scripts/lib/worktree-create.mjs';
import { trustedCredentialHost } from '../../scripts/lib/config.mjs';
import { powershellWrite } from '../../hooks/write-guard/read-only.mjs';

test('only this plugin\'s agents are this plugin\'s: another plugin\'s or a bare name is no one\'s', () => {
  assert.equal(agentName({ agent_type: 'zero-friction:reviewer' }), 'reviewer');
  assert.equal(agentName({ agent_type: 'other:reviewer' }), '');
  assert.equal(agentName({ agent_type: 'reviewer' }), '');
  assert.equal(agentName({}), '');
});

test('rtk rewrites only read-only commands, only in a set-up project, and says so once in auto mode', () => {
  for (const c of ['git status', 'git log --oneline -5', 'git diff main...HEAD', 'git branch -a', 'ls -la', 'grep -rn x src', 'rg foo', 'find . -name a.ts', 'cat a', 'head -5 a', 'vitest run', 'npm test', 'cargo test']) assert.equal(readOnlyCommand(c), true, c);
  for (const c of ['git push', 'git commit -m x', 'git reset --hard', 'git checkout main', 'git branch -D x', 'rm -rf x', 'mv a b', 'npm install', 'pnpm add x', 'curl https://x', 'wget x', 'find . -delete', 'find . -exec rm {} ;', 'git diff > out', 'cat a | sh', 'vitest -u', 'ls && rm x', 'echo $(rm x)']) assert.equal(readOnlyCommand(c), false, c);
  const bin = tmp('zf-rtk-');
  const rtk = path.join(bin, 'rtk');
  fs.writeFileSync(rtk, `#!${process.execPath}\nconst a = process.argv.slice(2); if (a[0] === 'rewrite') console.log('rtk ' + a[1]);`);
  fs.chmodSync(rtk, 0o755);
  const env = { PATH: [bin, path.dirname(process.execPath)].join(path.delimiter) };
  const on = repo({ addons: { rtk: { enabled: true } } });
  const input = (cwd, command) => ({ tool_name: 'Bash', cwd, tool_input: { command } });
  assert.deepEqual(rewrite(input(on, 'git status'), env), { command: 'rtk git status' });
  assert.equal(rewrite(input(on, 'git push origin main'), env), null, 'a deny rule on git push still matches');
  // A user-layer default alone (no project config) rewrites nothing.
  const home = tmp('zf-user-');
  write(home, 'config.json', JSON.stringify({ addons: { rtk: { enabled: true } } }));
  assert.equal(rewrite(input(repo(), 'git status'), { ...env, ZF_CONFIG_HOME: home }), null);
  assert.match(answer({ command: 'rtk git status' }, 'claude', 'auto', true).hookSpecificOutput.additionalContext, /rtk git status/);
  assert.equal(answer({ command: 'rtk git status' }, 'claude', 'auto', false), null, 'the note shows once');
  const sid = `rtk-${Date.now()}`;
  const hook = (cmd) => run('hooks/rtk-rewrite.mjs', { input: { ...input(on, cmd), session_id: sid, permission_mode: 'auto' }, env }).stdout;
  assert.match(hook('git status'), /additionalContext/);
  assert.equal(hook('git log'), '');
});

test('the project root is never looked for above the repository', () => {
  const outer = tmp('zf-outer-');
  write(outer, '.zero-friction/config.json', '{}');
  const inner = path.join(outer, 'clone');
  fs.mkdirSync(inner);
  git(inner, 'init', '-q');
  fs.mkdirSync(path.join(inner, 'src'));
  assert.equal(findProjectRoot(path.join(inner, 'src')), inner);
});

test('a worktree with ignored files that would be lost is kept; build output and copies of the main checkout are not', () => {
  const root = repo({});
  write(root, '.gitignore', '.env.local\ndist/\nnode_modules/\n*.log\n');
  write(root, '.env.local', 'A=1\n');
  git(root, 'add', '.gitignore'); git(root, 'commit', '-qm', 'ignore');
  const wt = path.join(tmp('zf-wts-'), 'w1');
  git(root, 'worktree', 'add', '-q', '-b', 'w1', wt);
  write(wt, 'dist/a.js', 'x'); write(wt, 'node_modules/p/i.js', 'x'); write(wt, 'debug.log', 'x');
  write(wt, '.env.local', 'A=1\n');
  assert.deepEqual(ignoredKept(wt, root), [], 'the same as the main checkout\'s copy');
  write(wt, '.env.local', 'A=2\n');
  assert.deepEqual(ignoredKept(wt, root), ['.env.local']);
  const r = removeWorktree(wt);
  assert.equal(r.removed, false); assert.match(r.reason, /ignored files that removing it would delete \(\.env\.local\)/);
  assert.ok(fs.existsSync(path.join(wt, '.env.local')));
  assert.equal(removeWorktree(wt, { discard: true }).removed, true);
});

test('close-plan refuses an id that leaves the deliveries folder and a Backlog line outside paths.backlog', () => {
  const root = repo({});
  assert.throws(() => closePlan(root, {}, '../../x'), /Invalid delivery id/);
  write(root, 'keep.md', 'precious\n');
  write(root, 'docs/backlog/item.md', 'planned\n');
  write(root, '.zero-friction/deliveries/D-1/plan.md', '# D-1 t\n\nBacklog: keep.md\n\n- [x] a\n\n## State\n\nPending decisions: none\n');
  const r = closePlan(root, {}, 'D-1');
  assert.equal(r.closed, true);
  assert.equal(r.backlog, ''); assert.equal(r.backlogOutside, 'keep.md');
  assert.ok(fs.existsSync(path.join(root, 'keep.md')));
  write(root, '.zero-friction/deliveries/D-2/plan.md', '# D-2 t\n\nBacklog: docs/backlog/item.md\n\n- [x] a\n\n## State\n\nPending decisions: none\n');
  assert.equal(closePlan(root, {}, 'D-2').backlog, 'docs/backlog/item.md');
  assert.equal(fs.existsSync(path.join(root, 'docs/backlog/item.md')), false);
});

test('quoting: a branch name cannot end a Bitbucket query string; cmd.exe never expands a % in an argument', () => {
  assert.equal(bbqString('x" OR state="MERGED'), 'x\\" OR state=\\"MERGED');
  assert.equal(bbqString('a\\b'), 'a\\\\b');
  assert.equal(shellQuoteFor('50%off %PATH%', 'win32'), '"50"^%"off "^%"PATH"^%""');
  assert.equal(shellQuoteFor("it's", 'linux'), "'it'\\''s'");
});

test('the commit-msg hook finds the plugin when it runs, through the repository\'s zf.mjs', () => {
  const text = hookScript('/old/cache/zero-friction/0.1.0');
  assert.ok(text.indexOf('ZF_PLUGIN_ROOT') < text.indexOf('.zero-friction/bin/zf.mjs'));
  assert.ok(text.indexOf('.zero-friction/bin/zf.mjs') < text.indexOf('/old/cache/zero-friction/0.1.0'), 'the install-time folder is the last try');
  assert.match(text, /commits\/commit-convention\.mjs check --file "\$1"/);
});

test('on-base removes its node_modules link itself, never what it points to', () => {
  const dir = tmp('zf-link-');
  const target = path.join(dir, 'real');
  write(target, 'keep.js', 'x');
  const link = path.join(dir, 'link');
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(unlinkLink(link), true);
  assert.ok(fs.existsSync(path.join(target, 'keep.js')));
  assert.equal(fs.existsSync(link), false);
});

test('the hooks\' fallback record folder is per user', () => {
  const d = fallbackStateDir({});
  assert.notEqual(path.basename(d), 'zero-friction');
  assert.match(path.basename(d), /^zero-friction-/);
  assert.equal(path.dirname(d), os.tmpdir());
});

test('changed-lines checks and the reuse engine skip with a note once the gate\'s time is gone', () => {
  const root = repo({});
  git(root, 'checkout', '-q', '-b', 'feat');
  write(root, 'src/a.js', 'x\n');
  const config = { commands: { changedLines: [{ name: 'slow', run: 'node -e "setTimeout(()=>{},60000)" {files}' }] }, gitHost: { baseBranch: 'main' } };
  const t0 = Date.now();
  const r = runChangedLines(root, config, { deadline: Date.now() + 1000 });
  assert.ok(Date.now() - t0 < 10000);
  assert.deepEqual(r.skipped, ['slow']);
  // The engine makes its folder in os.tmpdir(): a private one here, so no other test's folders are counted.
  const own = tmp('zf-own-tmp-');
  const saved = Object.fromEntries(['TMPDIR', 'TEMP', 'TMP'].map((k) => [k, process.env[k]]));
  for (const k of Object.keys(saved)) process.env[k] = own;
  try {
    assert.equal(os.tmpdir(), own);
    const s = scan(root, { reuse: { scan: 'command', command: 'echo {files}' }, gitHost: { baseBranch: 'main' } }, { files: ['src/a.js'], deadline: Date.now() + 1000 });
    assert.match(s.note, /skipped for time/);
    scan(root, { reuse: { scan: 'command', command: 'echo {files}' }, gitHost: { baseBranch: 'main' } }, { files: ['src/a.js'] });
    assert.deepEqual(fs.readdirSync(own), [], 'the engine\'s temporary folder goes');
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test('lint-file and the exit gate end with one stderr line and exit 0 on an internal error', () => {
  const preload = write(tmp('zf-pre-'), 'throw.mjs', "import fs from 'node:fs';\nconst e = fs.existsSync;\nfs.existsSync = function (p) { if (String(p).includes('THROW')) throw new Error('boom'); return e.call(this, p); };\n");
  const env = { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` };
  const root = repo({ commands: { lintFile: { '**/*.js': 'true {file}' }, affectedChecks: ['true {files}'] } });
  write(root, 'THROW.js', 'x\n');
  const lint = run('hooks/lint-file.mjs', { input: { cwd: root, tool_name: 'Write', tool_input: { file_path: path.join(root, 'THROW.js') } }, env });
  assert.equal(lint.code, 0); assert.match(lint.stderr, /lint-file: skipped after an internal error: boom/);
  const gate = run('hooks/exit-gate.mjs', { input: { cwd: root, hook_event_name: 'Stop', session_id: `t-${Date.now()}` }, env });
  assert.equal(gate.code, 0); assert.match(gate.stderr, /exit gate: skipped after an internal error: boom/);
  assert.equal(gate.stdout, '');
});

test('a worktree from code pushed by someone else gets no install and no trust; the person\'s own does', () => {
  const root = repo({});
  const bare = tmp('zf-origin-');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  const other = tmp('zf-other-');
  git(other, 'clone', '-q', bare, 'c');
  const c = path.join(other, 'c');
  git(c, 'config', 'user.email', 'someone@else.dev'); git(c, 'config', 'user.name', 'Else');
  git(c, 'checkout', '-q', '-b', 'theirs'); write(c, 'x.js', '1\n'); git(c, 'add', '-A'); git(c, 'commit', '-qm', 'theirs'); git(c, 'push', '-q', 'origin', 'theirs');
  git(root, 'checkout', '-q', '-b', 'mine'); write(root, 'm.js', '1\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'mine'); git(root, 'push', '-q', 'origin', 'mine'); git(root, 'checkout', '-q', 'main');
  git(root, 'fetch', '-q', 'origin');
  const config = { gitHost: { baseBranch: 'main' } };
  assert.equal(ownStart(root, 'HEAD', config), true);
  assert.equal(ownStart(root, 'origin/main', config), true);
  assert.equal(ownStart(root, 'origin/mine', config), true, 'pushed by this git user');
  assert.equal(ownStart(root, 'origin/theirs', config), false);
  write(root, '.zero-friction/config.json', JSON.stringify({ worktree: { install: 'node -e "require(\'fs\').writeFileSync(\'installed\', \'1\')"', dir: path.join(tmp('zf-wdir-'), '{repo}') } }));
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'config');
  const r = run('hooks/worktree-create.mjs', { args: ['--name', 'theirs'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  const wt = r.stdout.trim();
  assert.equal(fs.existsSync(path.join(wt, 'installed')), false);
  assert.match(r.stderr, /starts from code pushed by someone else/);
  const m = run('hooks/worktree-create.mjs', { args: ['--name', 'fresh'], cwd: root });
  assert.equal(m.code, 0, m.stderr);
  assert.ok(fs.existsSync(path.join(m.stdout.trim(), 'installed')));
});

test('the tracker token goes over https to Atlassian Cloud, or to the host the person\'s own file names', () => {
  assert.equal(trustedCredentialHost('https://acme.atlassian.net', []).ok, true);
  assert.equal(trustedCredentialHost('http://acme.atlassian.net', []).ok, false);
  assert.equal(trustedCredentialHost('https://evil.example', []).ok, false);
  assert.equal(trustedCredentialHost('https://jira.acme.dev/', [{ name: 'user', values: { tracker: { url: 'https://jira.acme.dev' } } }]).ok, true);
  assert.equal(trustedCredentialHost('https://jira.acme.dev/', [{ name: 'project', values: { tracker: { url: 'https://jira.acme.dev' } } }]).ok, false, 'the project file alone never decides');
});

test('PowerShell: the read-only agents are held on its writes too, and the write guard runs on it', () => {
  for (const c of ['Set-Content a.ts x', 'Remove-Item -Recurse src', 'rm a', 'Get-ChildItem | Out-File x', 'git diff > x.txt', '[IO.File]::WriteAllText("a","b")']) assert.ok(powershellWrite(c), c);
  for (const c of ['Get-Content a.ts', 'git log -- src/rm.ts', 'Select-String -Path src/*.ts -Pattern x', 'Get-Content a > $null']) assert.equal(powershellWrite(c), null, c);
  const root = repo({});
  const guard = (command) => run('hooks/write-guard.mjs', { input: { cwd: root, agent_type: 'zero-friction:reviewer', tool_name: 'PowerShell', tool_input: { command } } }).json?.hookSpecificOutput?.permissionDecision || 'allow';
  assert.equal(guard('Set-Content a.ts x'), 'deny');
  assert.equal(guard('git commit -m x'), 'deny');
  assert.equal(guard('Get-Content a.ts'), 'allow');
  const hooks = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks/hooks.json'), 'utf8')).hooks;
  assert.ok(hooks.PreToolUse.some((h) => h.matcher === 'Bash|PowerShell' && /write-guard\.mjs/.test(h.hooks[0].command)));
});
