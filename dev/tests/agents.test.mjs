// zero-friction outside Claude Code: Codex runs the plugin's hooks as they are, Gemini CLI through the extension
// that gemini-extension.mjs builds. The hook input of both is read into Claude Code's shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { repo, write, run, git, PLUGIN, tmp } from './helpers.mjs';

const LINT = "const s=require('fs').readFileSync(process.argv[2],'utf8'); if(s.includes('BAD')){console.error('found BAD in '+process.argv[2]);process.exit(1)}";
const project = () => {
  const root = repo({ commands: { lintFile: { '**/*.js': 'node tools/lint.cjs {file}' }, formatFile: {}, affectedChecks: [] }, paths: { frozen: ['frozen.js'] } });
  write(root, 'tools/lint.cjs', LINT); write(root, 'frozen.js', 'old\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'tools');
  return root;
};

test('hook input from Codex and Gemini CLI reads as Claude Code\'s', async () => {
  const { normalizeInput, patchFiles } = await import('../../scripts/lib/hookio.mjs');
  const patch = '*** Begin Patch\n*** Add File: src/new.js\n+x\n*** Update File: src/old.js\n*** Move to: src/moved.js\n@@\n-a\n+b\n*** Delete File: gone.js\n*** End Patch\n';
  assert.deepEqual(patchFiles(patch), ['src/new.js', 'src/old.js', 'src/moved.js', 'gone.js']);
  const codex = normalizeInput({ hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { command: patch } }, {});
  assert.equal(codex.client, 'codex'); assert.equal(codex.tool_name, 'Edit');
  assert.equal(codex.tool_input.file_path, 'src/new.js'); assert.equal(codex.files.length, 4);
  assert.equal(normalizeInput({ tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Add File: a.js\n+x\n*** End Patch' } }, {}).tool_name, 'Write', 'only new files is a Write');
  assert.equal(normalizeInput({ hook_event_name: 'SessionStart' }, { PLUGIN_ROOT: '/p', PLUGIN_DATA: '/d' }).client, 'codex', 'Codex sets PLUGIN_ROOT and PLUGIN_DATA for plugin hooks');
  assert.equal(normalizeInput({ hook_event_name: 'Stop', turn_id: 't1' }, { PLUGIN_ROOT: '/p' }).client, 'codex', 'or sends a turn_id');
  assert.equal(normalizeInput({ hook_event_name: 'SessionStart' }, { PLUGIN_ROOT: '/p' }).client, 'claude', 'PLUGIN_ROOT alone (a person\'s shell) is no sign of Codex');
  const gem = normalizeInput({ hook_event_name: 'BeforeTool', tool_name: 'replace', tool_input: { file_path: '/r/a.js' } }, {});
  assert.deepEqual([gem.client, gem.hook_event_name, gem.tool_name, gem.files], ['gemini', 'PreToolUse', 'Edit', ['/r/a.js']]);
  assert.equal(normalizeInput({ hook_event_name: 'AfterAgent' }, {}).hook_event_name, 'Stop');
  assert.equal(normalizeInput({ hook_event_name: 'SessionStart' }, { ZF_AGENT: 'gemini' }).client, 'gemini');
  const claude = normalizeInput({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'a.js' } }, {});
  assert.deepEqual([claude.client, claude.tool_name, claude.files], ['claude', 'Edit', ['a.js']]);
});

test('write-guard stops a frozen file in a Codex patch and answers Gemini CLI in its own format', () => {
  const root = project();
  const codex = run('hooks/write-guard.mjs', { input: { cwd: root, hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Add File: ok.js\n+x\n*** Update File: frozen.js\n@@\n-old\n+new\n*** End Patch\n' } } });
  assert.equal(codex.json.hookSpecificOutput.permissionDecision, 'deny', 'the second file of the patch counts too');
  assert.match(codex.json.hookSpecificOutput.permissionDecisionReason, /frozen\.js is frozen/);
  const gem = run('hooks/write-guard.mjs', { input: { cwd: root, hook_event_name: 'BeforeTool', tool_name: 'write_file', tool_input: { file_path: path.join(root, 'frozen.js'), content: 'new' } } });
  assert.equal(gem.json.decision, 'deny'); assert.match(gem.json.reason, /frozen/);
  assert.equal(run('hooks/write-guard.mjs', { input: { cwd: root, hook_event_name: 'BeforeTool', tool_name: 'write_file', tool_input: { file_path: path.join(root, 'fine.js') } } }).stdout, '');
});

test('lint-file lints every file of a Codex patch', () => {
  const root = project();
  write(root, 'src/a.js', 'ok\n'); write(root, 'src/b.js', 'BAD\n');
  const r = run('hooks/lint-file.mjs', { input: { cwd: root, hook_event_name: 'PostToolUse', tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Add File: src/a.js\n+ok\n*** Add File: src/b.js\n+BAD\n*** End Patch\n' } } });
  assert.equal(r.code, 2); assert.match(r.stderr, /found BAD in src\/b\.js/); assert.doesNotMatch(r.stderr, /src\/a\.js\n/);
});

test('session start tells Codex and Gemini CLI where the plugin is', () => {
  const root = repo();
  const ctx = (env) => run('hooks/session-start.mjs', { input: { cwd: root, hook_event_name: 'SessionStart' }, env }).json.hookSpecificOutput.additionalContext;
  assert.match(ctx({ PLUGIN_ROOT: PLUGIN, PLUGIN_DATA: tmp('zf-pd-') }), new RegExp(`In this Codex session, \`\\$\\{CLAUDE_PLUGIN_ROOT\\}\` in the zero-friction skills is ${PLUGIN.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}`));
  assert.match(ctx({ ZF_AGENT: 'gemini' }), /In this Gemini CLI session/);
  assert.doesNotMatch(ctx({}), /In this .* session/);
});

test('the Gemini CLI extension carries the skills and runs the hooks from the installed plugin', () => {
  const dir = path.join(tmp('zf-gem-'), 'zero-friction');
  const r = run('setup/gemini-extension.mjs', { args: ['build', '--dir', dir, '--json'] });
  assert.equal(r.code, 0, r.stderr);
  const version = JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).version;
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'gemini-extension.json'), 'utf8')).version, version);
  const hooks = JSON.parse(fs.readFileSync(path.join(dir, 'hooks', 'hooks.json'), 'utf8')).hooks;
  assert.deepEqual(Object.keys(hooks), ['SessionStart', 'BeforeTool', 'AfterTool', 'AfterAgent'], 'Gemini CLI\'s own event names');
  assert.match(hooks.BeforeTool[0].hooks[0].command, /\$\{extensionPath\}\$\{\/\}run-hook\.mjs" write-guard/);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'skills')).sort(), fs.readdirSync(path.join(PLUGIN, 'skills')).sort());
  // An older extension is refreshed at session start, and the hook runs from the plugin with ZF_AGENT=gemini.
  const manifest = path.join(dir, 'gemini-extension.json');
  fs.writeFileSync(manifest, JSON.stringify({ name: 'zero-friction', version: '0.0.1' }));
  fs.rmSync(path.join(dir, 'skills', 'delivering'), { recursive: true });
  const root = repo();
  const env = { ...process.env, ZF_PLUGIN_ROOT: '', PLUGIN_ROOT: '', ZF_AGENT: '' };
  const s = spawnSync(process.execPath, [path.join(dir, 'run-hook.mjs'), 'session-start'], { input: JSON.stringify({ cwd: root, hook_event_name: 'SessionStart' }), encoding: 'utf8', env });
  assert.equal(s.status, 0, s.stderr);
  assert.match(JSON.parse(s.stdout).hookSpecificOutput.additionalContext, /In this Gemini CLI session/);
  assert.equal(JSON.parse(fs.readFileSync(manifest, 'utf8')).version, version);
  assert.ok(fs.existsSync(path.join(dir, 'skills', 'delivering', 'SKILL.md')));
  // A plugin that cannot be found leaves Gemini CLI alone.
  fs.writeFileSync(path.join(dir, 'plugin-root.json'), JSON.stringify({ root: path.join(dir, 'missing') }));
  const none = spawnSync(process.execPath, [path.join(dir, 'run-hook.mjs'), 'write-guard'], { input: '{}', encoding: 'utf8', env: { ...env, HOME: tmp('zf-home-'), USERPROFILE: '', CODEX_HOME: tmp('zf-cx-'), CLAUDE_CODE_PLUGIN_CACHE_DIR: tmp('zf-cc-') } });
  assert.equal(none.status, 0); assert.equal(none.stdout, '');
});

test('other-agents setup mirrors the skills for Codex and Gemini CLI and lets Gemini read AGENTS.md', async () => {
  const root = repo({});
  write(root, '.claude/skills/working-in-nx/SKILL.md', '---\nname: working-in-nx\ndescription: x\n---\nbody\n');
  write(root, '.gemini/settings.json', JSON.stringify({ general: { vimMode: true } }));
  const r = run('setup/other-agents.mjs', { args: ['setup', '--agents', 'codex,gemini', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.skills, 'add');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.zero-friction/config.json'), 'utf8')).mirror, [{ from: '.claude/skills', to: '.agents/skills' }]);
  assert.equal(fs.readFileSync(path.join(root, '.agents/skills/working-in-nx/SKILL.md'), 'utf8'), fs.readFileSync(path.join(root, '.claude/skills/working-in-nx/SKILL.md'), 'utf8'));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.gemini/settings.json'), 'utf8')), { general: { vimMode: true }, context: { fileName: ['AGENTS.md', 'GEMINI.md'] } });
  assert.match(r.json.notes.join('\n'), /codex plugin add zero-friction@zero-friction/);
  const again = run('setup/other-agents.mjs', { args: ['check', '--json'], cwd: root }).json;
  assert.equal(again.skills, 'mirror'); assert.equal(again.gemini.readsAgents, true);
  // A project that writes its skills in .agents/skills keeps that folder as the source.
  const own = repo({});
  write(own, '.agents/skills/mine/SKILL.md', '---\nname: mine\ndescription: x\n---\n');
  assert.equal(run('setup/other-agents.mjs', { args: ['setup', '--agents', 'codex', '--json'], cwd: own }).json.skills, 'own');
  assert.equal(JSON.parse(fs.readFileSync(path.join(own, '.zero-friction/config.json'), 'utf8')).mirror, undefined);
  // Installing a stack skill refreshes the copy at once.
  const { mirrorSkills } = await import('../../scripts/setup/install-stack-skills.mjs');
  write(root, '.claude/skills/working-in-nx/SKILL.md', 'changed\n');
  assert.equal(mirrorSkills(root).length, 1);
  assert.equal(fs.readFileSync(path.join(root, '.agents/skills/working-in-nx/SKILL.md'), 'utf8'), 'changed\n');
});

test('zf.mjs finds the plugin in Codex\'s cache on a machine without Claude Code', async () => {
  const cx = tmp('zf-cx-');
  const copy = path.join(cx, 'plugins', 'cache', 'zero-friction', 'zero-friction', '0.20.0');
  fs.mkdirSync(path.join(copy, '.claude-plugin'), { recursive: true });
  fs.copyFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), path.join(copy, '.claude-plugin', 'plugin.json'));
  const { candidates } = await import('../../scripts/setup/templates/zf.mjs');
  assert.deepEqual(candidates({ CODEX_HOME: cx, CLAUDE_CODE_PLUGIN_CACHE_DIR: tmp('zf-none-') }, tmp('zf-cwd-')), [copy]);
});

test('the plugin manifests for Claude Code and Codex carry the same version as package.json', () => {
  const v = (f) => JSON.parse(fs.readFileSync(path.join(PLUGIN, f), 'utf8')).version;
  assert.equal(v('.codex-plugin/plugin.json'), v('package.json'));
  assert.equal(v('.claude-plugin/plugin.json'), v('package.json'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(PLUGIN, '.codex-plugin/plugin.json'), 'utf8')).name, 'zero-friction');
});
