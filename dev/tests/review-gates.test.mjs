import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp, PLUGIN } from './helpers.mjs';
import { portsFor, servicesOf, fillPorts, playgroundUrl } from '../../scripts/lib/worktrees.mjs';
import { parseFindings, addedLines } from '../../scripts/checks/changed-lines.mjs';
import { checkMessage, buildMessage, settingsOf } from '../../scripts/commits/commit-convention.mjs';
import { commandLines } from '../../scripts/setup/agents-block.mjs';
import { configFor } from '../../scripts/lib/config.mjs';
import { matches } from '../../scripts/lib/glob.mjs';
import { lintFile } from '../../scripts/friction/lint-skill.mjs';
import { installStackSkills, updateStackSkills, outdatedPacks, MARKER } from '../../scripts/setup/install-stack-skills.mjs';
import { hookScript } from '../../scripts/commits/git-hook.mjs';

test('named ports per service, and {port} filled in URLs and playgrounds', () => {
  const config = { worktree: { portBase: 9000, portsPerSlot: 20, ports: { storybook: 0, app: 1, shell: 5, api: 9 } }, ui: { playgrounds: [{ name: 'shell', url: 'http://localhost:{port}/home' }, { name: 'elements', url: 'http://localhost:{port}/x?api={port:api}' }] } };
  const p = portsFor(2, 9000, 20, servicesOf(config));
  assert.deepEqual([p.storybook, p.shell, p.api], [9040, 9045, 9049]);
  assert.equal(playgroundUrl(config, 'shell', p), 'http://localhost:9045/home', '{port} is the service named like the playground');
  assert.equal(playgroundUrl(config, 'elements', p), 'http://localhost:9041/x?api=9049', 'else the app, and {port:<name>} picks one');
  assert.throws(() => fillPorts('http://x:{port:nope}', p), /no port named "nope"/);
  assert.deepEqual(Object.keys(portsFor(0)).sort(), ['app', 'e2e', 'range', 'storybook'], 'defaults stay Storybook, app and e2e');
});

test('ports.mjs recomputes the slot ports from the config and lists the URLs', () => {
  const root = repo({ worktree: { portBase: 7000, portsPerSlot: 4, ports: { storybook: 0, shell: 2 } }, ui: { storybookUrl: 'http://localhost:{port}', playgrounds: [{ name: 'shell', url: 'http://localhost:{port}/' }] } });
  const r = run('delivery/ports.mjs', { args: ['--json'], cwd: root });
  assert.equal(r.json.ports.shell, 7002);
  assert.deepEqual(r.json.urls, { storybook: 'http://localhost:7000', shell: 'http://localhost:7002/' });
});

test('changed-lines keeps findings on added lines only, whitespace-only changes left out', () => {
  const root = repo({ commands: { changedLines: [{ name: 'no-todo', run: 'node scan.cjs {files}', files: '**/*.ts' }] } });
  write(root, 'scan.cjs', "for(const f of process.argv.slice(2)){require('node:fs').readFileSync(f,'utf8').split('\\n').forEach((l,i)=>{if(/TODO/.test(l))console.log(`${f}:${i+1}:1 no TODO`)})}\n");
  write(root, 'a.ts', 'const a = 1; // TODO old\nconst b = 2;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base');
  write(root, 'a.ts', 'const a = 1;  // TODO old\nconst b = 2;\nconst c = 3; // TODO new\n');
  const r = run('checks/changed-lines.mjs', { args: ['--json'], cwd: root });
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.deepEqual(r.json.findings.map((f) => f.line), [3], 'only the new line; the reformatted old one is not new');
  assert.deepEqual(parseFindings('a.ts\n  3:5  error  no TODO\n', root).map((f) => `${f.file}:${f.line}`), ['a.ts:3'], 'stylish layout');
});

test('exit gate blocks on a finding on a changed line', () => {
  const root = repo({ commands: { affectedChecks: [], changedLines: [{ name: 'no-todo', run: 'node scan.cjs {files}' }] } });
  write(root, 'scan.cjs', "for(const f of process.argv.slice(2)){require('node:fs').readFileSync(f,'utf8').split('\\n').forEach((l,i)=>{if(/TODO/.test(l))console.log(`${f}:${i+1} no TODO`)})}\n");
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'tool');
  write(root, 'b.ts', 'x // TODO\n');
  const r = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: `cl-${Date.now()}` } });
  assert.equal(r.json?.decision, 'block', r.stdout + r.stderr);
  assert.match(r.json.reason, /b\.ts:1/);
});

test('change lines: order by type and first in the body', () => {
  const settings = settingsOf({ commits: { types: ['breaking', 'feat', 'improve', 'fix'], changeLines: '- [{type}] {text}', changeLinesOrder: 'types', changeLinesFirst: true } });
  assert.match(checkMessage('feat(ui): a\n\n- [fix] b\n- [feat] c', { settings }).join(' '), /order the change lines/);
  assert.match(checkMessage('feat(ui): a\n\nwhy\n\n- [feat] c', { settings }).join(' '), /come first/);
  assert.deepEqual(checkMessage('feat(ui): a\n\n- [feat] c\n- [fix] b\n\nwhy', { settings }), []);
  assert.match(buildMessage({ type: 'feat', subject: 'a', changes: [{ type: 'fix', text: 'b' }, { type: 'feat', text: 'c' }] }, { settings }), /- \[feat\] c\n- \[fix\] b/);
});

test('published.mjs says whether a file and a name were in the last release tag', () => {
  const root = repo({ changelog: { tagPattern: '{project}@*' }, projects: [{ name: 'ui', path: 'libs/ui', type: 'library' }] });
  write(root, 'libs/ui/a.ts', 'export const oldThing = 1;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'release'); git(root, 'tag', 'ui@1.0.0');
  write(root, 'libs/ui/b.ts', 'export const newThing = 2;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'more');
  const r = run('delivery/published.mjs', { args: ['libs/ui/a.ts', 'libs/ui/b.ts', '--json'], cwd: root });
  assert.equal(r.json.tag, 'ui@1.0.0');
  assert.deepEqual(r.json.items.map((i) => i.released), [true, false]);
  const s = run('delivery/published.mjs', { args: ['--symbol', 'oldThing', '--project', 'ui', '--json'], cwd: root });
  assert.equal(s.json.items[0].released, true);
  assert.equal(run('delivery/published.mjs', { args: ['x', '--project', 'other'], cwd: root }).code, 3, 'no tag for that project');
});

test('git-hook installs a commit-msg hook that checks messages, and stays away from managed hooks', () => {
  const root = repo({ commits: { convention: 'conventional' } });
  assert.equal(run('commits/git-hook.mjs', { args: ['install'], cwd: root }).code, 0);
  const hook = path.join(root, '.git', 'hooks', 'commit-msg');
  assert.match(fs.readFileSync(hook, 'utf8'), /zero-friction commit-msg/);
  write(root, 'x.txt', '1\n'); git(root, 'add', '-A');
  assert.throws(() => git(root, 'commit', '-q', '-m', 'did stuff'), 'a bad message is refused');
  git(root, 'commit', '-q', '-m', 'fix(ui): keep the value');
  const managed = repo({});
  git(managed, 'config', 'core.hooksPath', '.githooks');
  const r = run('commits/git-hook.mjs', { args: ['install', '--json'], cwd: managed });
  assert.equal(r.code, 1); assert.match(r.json.why, /core.hooksPath/);
  assert.match(hookScript('/p'), /exit 0; fi/, 'without the plugin the commit goes through');
});

test('agents block keeps globs in backticks so formatters leave them alone', () => {
  const text = commandLines({ commands: { lintFile: { '**/*.ts': 'npx oxlint {file}' } } }, null);
  assert.match(text, /`npx oxlint \{file\}` for `\*\*\/\*\.ts`/);
});

test('config.mjs for gives the file of each stack or usage skill, and names the missing ones', () => {
  const root = repo({});
  write(root, '.claude/skills/repo-angular/SKILL.md', '---\nname: repo-angular\n---\n');
  write(root, 'skills/lib-architecture/SKILL.md', '---\nname: lib-architecture\n---\n');
  const config = { stackSkills: { 'libs/**': ['repo-angular', 'lib-architecture', 'gone'] } };
  const r = configFor(config, 'libs/ui/a.ts', matches, root);
  assert.deepEqual(r.skillFiles, { 'repo-angular': '.claude/skills/repo-angular/SKILL.md', 'lib-architecture': 'skills/lib-architecture/SKILL.md' });
  assert.deepEqual(r.missingSkills, ['gone']);
});

test('lint-skill reports broken relative links of any kind, in SKILL.md and references', () => {
  const dir = tmp('zf-skill-');
  const skill = path.join(dir, 'checking-things');
  write(skill, 'SKILL.md', '---\nname: checking-things\ndescription: Checks things. Not for other things.\n---\n\nRun [the script](scripts/run.mjs) and read [guide](references/guide.md).\n');
  write(skill, 'references/guide.md', 'See [data](data/table.csv).\n');
  const issues = lintFile(path.join(skill, 'SKILL.md'), 'skill').map((i) => i.msg);
  assert.ok(issues.includes('broken link scripts/run.mjs'));
  assert.ok(issues.some((m) => /references\/guide\.md has a broken link data\/table\.csv/.test(m)));
});

test('stack skills: a pack keeps a marker; --update refreshes the pack text and keeps "This project" and added files', () => {
  const stacks = tmp('zf-stacks-');
  write(stacks, 'pack-a/stack.json', JSON.stringify({ skill: 'working-in-a', label: 'A', detect: { files: ['a.json'] }, globs: ['**/*.a'] }));
  write(stacks, 'pack-a/SKILL.md', '---\nname: working-in-a\ndescription: A. Not for B.\n---\n\nRule one.\n\n## This project\n\n<!-- setup: fill -->\n');
  const root = repo({});
  installStackSkills(root, ['working-in-a'], { stacksDir: stacks, fill: { 'working-in-a': 'We use A here.' } });
  const dir = path.join(root, '.claude', 'skills', 'working-in-a');
  assert.ok(fs.existsSync(path.join(dir, MARKER)));
  write(dir, 'references/ours.md', 'project file\n');
  assert.deepEqual(outdatedPacks(root, { stacksDir: stacks }), []);
  write(stacks, 'pack-a/SKILL.md', '---\nname: working-in-a\ndescription: A. Not for B.\n---\n\nRule one.\nRule two.\n\n## This project\n\n<!-- setup: fill -->\n');
  assert.deepEqual(outdatedPacks(root, { stacksDir: stacks }).map((o) => o.skill), ['working-in-a']);
  updateStackSkills(root, { stacksDir: stacks });
  const md = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
  assert.match(md, /Rule two/); assert.match(md, /We use A here\./); assert.doesNotMatch(md, /setup: fill/);
  assert.ok(fs.existsSync(path.join(dir, 'references', 'ours.md')), 'files the project added stay');
  assert.deepEqual(outdatedPacks(root, { stacksDir: stacks }), []);
});

test('a worktree that started from HEAD for lack of the remote says so at session start', () => {
  const root = repo({ gitHost: { baseBranch: 'main' } });
  git(root, 'remote', 'add', 'origin', path.join(tmp('zf-none-'), 'missing.git'));
  const r = run('hooks/worktree-create.mjs', { args: ['--name', 'DEV-9'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  const wt = r.stdout.trim();
  assert.match(JSON.parse(fs.readFileSync(path.join(wt, '.zf-slot'), 'utf8')).note, /could not reach origin/);
  const s = run('hooks/session-start.mjs', { input: { cwd: wt } });
  assert.match(s.json.hookSpecificOutput.additionalContext, /did not start where the plugin wanted/);
});

test('message --changes keeps a ";" inside a change, and check flags a broken change line', () => {
  const root = repo({ commits: { convention: 'conventional', types: ['feat', 'improve'], changeLines: '- [{type}] {text}' } });
  const r = run('commits/commit-convention.mjs', { args: ['message', '--type', 'feat', '--subject', 'a', '--changes', 'feat:keep it; or not;improve:c'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /- \[feat\] keep it; or not\n- \[improve\] c/);
  const settings = settingsOf({ commits: { types: ['feat'], changeLines: '- [{type}] {text}' } });
  assert.match(checkMessage('feat(x): a\n\n- [feat] ok\n- [keep the old, x] y', { settings }).join(' '), /starts like a change line/);
});

test('a service can have its own port family: base + slot × step', () => {
  const config = { worktree: { portBase: 9000, portsPerSlot: 1, ports: { storybook: 0, playground: { base: 4200 }, api: { base: 8080, step: 10 } } } };
  const p = portsFor(3, 9000, 1, servicesOf(config));
  assert.deepEqual([p.storybook, p.playground, p.api], [9003, 4203, 8110]);
});

test('worktrees start from the base set with worktree-base.mjs, and from the parent worktree branch when nested', () => {
  const root = repo({ gitHost: { baseBranch: 'main' } });
  git(root, 'checkout', '-q', '-b', 'DEV-1006'); write(root, 'dev.txt', 'issue work\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'issue work');
  git(root, 'checkout', '-q', 'main');
  assert.equal(run('delivery/worktree-base.mjs', { args: ['set', 'DEV-1006'], cwd: root }).code, 0);
  const a = run('hooks/worktree-create.mjs', { args: ['--name', 'plan-a'], cwd: root });
  assert.equal(a.code, 0, a.stderr);
  assert.ok(fs.existsSync(path.join(a.stdout.trim(), 'dev.txt')), 'built on DEV-1006, not on main');
  assert.match(a.stderr, /starts from the base set with worktree-base/);
  run('delivery/worktree-base.mjs', { args: ['clear'], cwd: root });
  // A worktree made from inside another one builds on that worktree's branch.
  const parent = run('hooks/worktree-create.mjs', { args: ['--name', 'DEV-1006-wt'], cwd: root }).stdout.trim();
  git(parent, 'checkout', '-q', 'DEV-1006');
  const child = run('hooks/worktree-create.mjs', { args: ['--name', 'block-1'], cwd: parent });
  assert.equal(child.code, 0, child.stderr);
  assert.ok(fs.existsSync(path.join(child.stdout.trim(), 'dev.txt')), 'the sub-worktree sees the parent branch');
  assert.match(child.stderr, /worktree it was made from \(DEV-1006\)/);
});

test('assemble --prepare makes the delivery branch the base; close-plan clears it', () => {
  const root = repo({ gitHost: { baseBranch: 'main' } });
  const r = run('delivery/assemble-delivery.mjs', { args: ['DLV-3', '--prepare', '--base', 'main', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(run('delivery/worktree-base.mjs', { args: ['show', '--json'], cwd: root }).json.ref, 'delivery/DLV-3');
  assert.ok(fs.existsSync(path.join(root, '.claude/worktrees/delivery-DLV-3/.zf-slot')), 'the delivery worktree has its own ports');
  run('delivery/init-delivery.mjs', { args: ['DLV-3', 'Title', '--blocks', 'a'], cwd: root });
  run('delivery/close-plan.mjs', { args: ['DLV-3', '--force'], cwd: root });
  assert.deepEqual(run('delivery/worktree-base.mjs', { args: ['show', '--json'], cwd: root }).json, {});
});

test('plugins installed per folder are installed again for a new worktree', async () => {
  const { installsToRepeat, samePath, repeatInstalls } = await import('../../scripts/lib/plugin-scope.mjs');
  const installed = { version: 2, plugins: {
    'zero-friction@zero-friction': [{ scope: 'project', projectPath: 'C:\\Dev\\mk-particles-lib' }, { scope: 'user' }],
    'context-mode@context-mode': [{ scope: 'project', projectPath: 'C:/Dev/mk-particles-lib' }, { scope: 'project', projectPath: 'C:\\Dev\\mk-particles-lib\\.claude\\worktrees\\DEV-1006' }],
    'other@x': { scope: 'project', projectPath: 'C:\\Dev\\zero' },
  } };
  assert.ok(samePath('C:\\dev\\mk-particles-lib', 'C:/Dev/mk-particles-lib/', 'win32'), 'Windows paths compare without case');
  assert.ok(!samePath('/home/a/Repo', '/home/a/repo', 'linux'));
  assert.deepEqual(installsToRepeat(installed, 'C:\\dev\\mk-particles-lib', 'C:\\Dev\\mk-particles-lib\\.claude\\worktrees\\DEV-1006', 'win32'),
    [{ id: 'zero-friction@zero-friction', scope: 'project' }], 'only what the main checkout has and the worktree, spelled the same, lacks');

  const root = repo();
  write(root, '.claude/settings.json', '{\n  "enabledPlugins": { "zero-friction@zero-friction": true }\n}\n');
  const wt = path.join(root, '.claude', 'worktrees', 'w1');
  write(wt, '.claude/settings.json', '{\n  "enabledPlugins": { "zero-friction@zero-friction": true }\n}\n');
  const calls = [];
  const fake = { version: 2, plugins: { 'zero-friction@zero-friction': [{ scope: 'project', projectPath: root }] } };
  const done = repeatInstalls(root, wt, { installed: fake, log: () => {}, run: (id, scope, cwd) => {
    calls.push([id, scope, cwd]);
    fs.writeFileSync(path.join(cwd, '.claude/settings.json'), '{"enabledPlugins":{"zero-friction@zero-friction":true}}');
    return { ok: true, output: '' };
  } });
  assert.deepEqual(calls, [['zero-friction@zero-friction', 'project', wt]]);
  assert.equal(done[0].ok, true);
  assert.match(fs.readFileSync(path.join(wt, '.claude/settings.json'), 'utf8'), /^\{\n {2}"enabledPlugins"/, 'the committed settings file is put back as it was');
  assert.deepEqual(repeatInstalls(root, wt, { installed: { plugins: {} }, run: () => assert.fail('nothing to install') }), []);
});
