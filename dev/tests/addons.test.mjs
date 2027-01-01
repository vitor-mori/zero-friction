import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp, PLUGIN } from './helpers.mjs';
import { check, plan, apply, installCommand, removePromptHook, portableCodegraphHooks, isPromptHook, cloudScript } from '../../scripts/setup/addons.mjs';
import { rewrite, answer } from '../../hooks/rtk-rewrite.mjs';
import { cloudAddons } from '../../hooks/cloud-addons.mjs';
import { renderBlock, ensureImport } from '../../scripts/setup/agents-block.mjs';
import { normalizeConfig } from '../../scripts/lib/config.mjs';

const NODE_DIR = path.dirname(process.execPath);
const exe = (dir, name, js) => { const f = write(dir, name, `#!${process.execPath}\n${js}`); fs.chmodSync(f, 0o755); return f; };

// Stand-ins that behave like the real CLIs for what setup asks of them.
function fakeTools(dir, { rtkRewrite = true } = {}) {
  exe(dir, 'rtk', `const a = process.argv.slice(2);
if (a[0] === 'gain') process.exit(0);
if (a[0] === '--version') { console.log('rtk 0.30.0'); process.exit(0); }
if (a[0] === '--help') { console.log('Commands: gain rewrite init'); process.exit(0); }
if (a[0] === 'rewrite') { if (!${rtkRewrite} ) process.exit(2); if (a[1] === '--help') process.exit(0); if (/^git status/.test(a[1])) { console.log('rtk ' + a[1]); process.exit(3); } if (a[1] === 'cat x') { console.log('no rewrite for cat'); process.exit(1); } process.exit(1); }
process.exit(0);`);
  exe(dir, 'codegraph', `const fs = require('fs'); const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('1.6.7'); process.exit(0); }
if (a[0] === 'telemetry') { if (a[1] === 'off') fs.writeFileSync(process.env.HOME + '/.cg-telemetry', 'off'); else console.log(fs.existsSync(process.env.HOME + '/.cg-telemetry') ? 'telemetry: off' : 'telemetry: on'); process.exit(0); }
if (a[0] === 'install') { fs.writeFileSync('.mcp.json', JSON.stringify({ mcpServers: { codegraph: { command: 'codegraph', args: ['serve', '--mcp'] } } }));
  fs.mkdirSync('.claude', { recursive: true });
  fs.writeFileSync('.claude/settings.json', JSON.stringify({ permissions: { allow: ['mcp__codegraph__*'] }, hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'codegraph prompt-hook' }] }] } }));
  fs.writeFileSync('.claude/CLAUDE.md', '<!-- CODEGRAPH_START -->\\n## CodeGraph\\n<!-- CODEGRAPH_END -->\\n'); process.exit(0); }
if (a[0] === 'init') { fs.mkdirSync('.codegraph'); process.exit(0); }
process.exit(0);`);
}

const envWith = (bin, home) => ({ PATH: [bin, NODE_DIR].join(path.delimiter), HOME: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude') });

test('install commands follow each tool\'s docs per OS and never use the crates.io rtk', () => {
  assert.match(installCommand('rtk', { platform: 'win32' }), /^winget install --id rtk-ai\.rtk/);
  assert.equal(installCommand('rtk', { platform: 'darwin', hasBrew: true, hasCurl: true }), 'brew install rtk');
  assert.match(installCommand('rtk', { platform: 'linux', hasBrew: false, hasCurl: true }), /rtk-ai\/rtk\/refs\/heads\/master\/install\.sh \| sh$/);
  assert.match(installCommand('codegraph', { platform: 'win32', hasNpm: false }), /install\.ps1 \| iex/);
  assert.equal(installCommand('codegraph', { platform: 'linux', hasCurl: true, hasNpm: true }), 'npm install -g @colbymchenry/codegraph', 'the versioned npm release comes before the remote script');
  assert.equal(installCommand('codegraph', { platform: 'win32', hasNpm: true }), 'npm install -g @colbymchenry/codegraph');
  assert.match(installCommand('codegraph', { platform: 'linux', hasCurl: true, hasNpm: false }), /install\.sh \| sh$/);
  for (const p of ['linux', 'darwin', 'win32']) assert.doesNotMatch(installCommand('rtk', { platform: p, hasCurl: true, hasBrew: true }), /cargo install rtk/);
});

test('ffmpeg install follows the system package manager, and never waits for a sudo password', () => {
  const has = (...names) => (c) => names.includes(c);
  assert.equal(installCommand('ffmpeg', { platform: 'win32', has: has('winget') }), 'winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements');
  assert.equal(installCommand('ffmpeg', { platform: 'win32', has: has('scoop') }), 'scoop install ffmpeg');
  assert.equal(installCommand('ffmpeg', { platform: 'win32', has: has('choco') }), 'choco install ffmpeg -y');
  assert.equal(installCommand('ffmpeg', { platform: 'win32', has: has() }), null);
  assert.equal(installCommand('ffmpeg', { platform: 'darwin', hasBrew: true, has: has() }), 'brew install ffmpeg');
  assert.equal(installCommand('ffmpeg', { platform: 'linux', root: true, has: has('apt-get') }), 'apt-get update && env DEBIAN_FRONTEND=noninteractive apt-get install -y ffmpeg');
  assert.equal(installCommand('ffmpeg', { platform: 'linux', root: false, has: has('sudo', 'dnf') }), 'sudo -n dnf install -y ffmpeg');
  assert.equal(installCommand('ffmpeg', { platform: 'linux', root: false, has: has('sudo', 'pacman') }), 'sudo -n pacman -S --noconfirm ffmpeg');
  assert.equal(installCommand('ffmpeg', { platform: 'linux', root: true, has: has('apk') }), 'apk add ffmpeg');
  assert.equal(installCommand('ffmpeg', { platform: 'linux', root: false, has: has('apt-get') }), null, 'no root and no sudo');
  assert.equal(installCommand('ffmpeg', { platform: 'linux', root: false, hasBrew: true, has: has() }), 'brew install ffmpeg');
});

test('ffmpeg is planned for projects that record evidence videos, or when asked; a stale configured path is a note', () => {
  const root = repo({ version: 1 });
  const ffState = (bin, stale = []) => ({ rtk: {}, codegraph: {}, mcp: [], ffmpeg: { bin, source: bin ? 'PATH' : null, stale } });
  const opts = { platform: 'win32', env: { PATH: '' } };
  const off = normalizeConfig({ addons: { codegraph: { enabled: false } } });
  assert.deepEqual(plan(ffState(null), off, opts), [], 'no UI: no evidence videos, ffmpeg not wanted');
  const ui = normalizeConfig({ ui: { storybookUrl: 'http://localhost:6006' }, addons: { codegraph: { enabled: false } } });
  const steps = plan(ffState(null), ui, { platform: 'darwin', env: { PATH: '' } });
  assert.deepEqual(steps.map((s) => `${s.addon}:${s.kind}`), ['ffmpeg:note'], 'no Homebrew: says how to install by hand');
  assert.match(steps[0].why, /winget install Gyan\.FFmpeg/);
  const noVideo = normalizeConfig({ ui: { storybookUrl: 'x' }, evidence: { video: { enabled: false } }, addons: { codegraph: { enabled: false } } });
  assert.deepEqual(plan(ffState(null), noVideo, opts), []);
  const forced = normalizeConfig({ addons: { codegraph: { enabled: false }, ffmpeg: { enabled: true } } });
  assert.equal(plan(ffState(null), forced, opts).length, 1);
  assert.deepEqual(plan(ffState(null), normalizeConfig({ ui: { storybookUrl: 'x' }, addons: { codegraph: { enabled: false }, ffmpeg: { enabled: false } } }), opts), []);
  assert.equal(plan(ffState(null), off, { ...opts, only: ['ffmpeg'] }).length, 1, '--only ffmpeg asks for it');
  const stale = plan(ffState('ffmpeg', [{ from: 'evidence.ffmpeg', path: 'C:/old/ffmpeg.exe' }]), ui, opts);
  assert.deepEqual(stale.map((s) => `${s.addon}:${s.kind}`), ['ffmpeg:note']);
  assert.match(stale[0].why, /C:\/old\/ffmpeg\.exe, which no longer exists; using ffmpeg instead; fix, after the person's yes: config\.mjs unset evidence\.ffmpeg --user/);
  assert.match(cloudScript(normalizeConfig({ addons: { cloud: { install: ['ffmpeg'] } } })), /command -v ffmpeg .*apt-get install -y ffmpeg/);
  void root;
});

test('plan skips what is installed and wired, and installs what is missing', () => {
  const root = repo({ addons: { rtk: { enabled: true }, codegraph: { enabled: true } } });
  const home = tmp('zf-home-');
  const config = normalizeConfig({ addons: { rtk: { enabled: true }, codegraph: { enabled: true }, plugins: { enabled: false } } });
  const none = plan(check(root, config, envWith(tmp('zf-empty-'), home), home), config, { platform: 'linux', env: { PATH: '' } });
  assert.deepEqual(none.filter((s) => s.kind === 'install').map((s) => s.addon), [], 'no installer without curl, brew or npm: notes instead');
  assert.ok(none.some((s) => s.kind === 'note' && /install rtk by hand/.test(s.why)));

  const bin = tmp('zf-bin-'); fakeTools(bin);
  const state = check(root, config, envWith(bin, home), home);
  assert.equal(state.rtk.real, true); assert.equal(state.rtk.rewrite, true); assert.equal(state.codegraph.version, '1.6.7');
  const steps = plan(state, config, { platform: 'linux', env: envWith(bin, home) });
  assert.deepEqual(steps.map((s) => `${s.addon}:${s.kind}:${s.run || s.fn || ''}`), [
    'rtk:note:',
    'codegraph:wire:codegraph install --yes --target=claude --location=local',
    'codegraph:wire:codegraph init',
    'codegraph:wire:ignoreIndex',
    'codegraph:tune:removePromptHook',
    'codegraph:tune:codegraph telemetry off',
  ]);
});

test('apply wires codegraph for the project only, drops its prompt hook, turns telemetry off; a second plan has nothing to do', () => {
  const root = repo({ version: 1 });
  const home = tmp('zf-home-');
  const bin = tmp('zf-bin-'); fakeTools(bin);
  const env = envWith(bin, home);
  const config = normalizeConfig({ addons: { codegraph: { enabled: true }, plugins: { enabled: false } } });
  const done = apply(root, plan(check(root, config, env, home), config, { platform: 'linux', env }), { env, home });
  assert.ok(done.every((s) => s.ok), JSON.stringify(done));
  const settings = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8'));
  assert.equal(settings.hooks, undefined, 'prompt hook removed');
  assert.deepEqual(settings.permissions.allow, ['mcp__codegraph__*']);
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^\.codegraph\/$/m, 'the index stays out of git');
  const again = plan(check(root, config, env, home), config, { platform: 'linux', env });
  assert.deepEqual(again, []);
  const keep = normalizeConfig({ addons: { codegraph: { enabled: true, promptHook: true } } });
  assert.equal(removePromptHook(root), false);
  assert.ok(!plan(check(root, keep, env, home), keep, { env }).some((s) => s.fn === 'removePromptHook'));
});

test('codegraph\'s prompt hook is found and removed in every spelling (codegraph.cmd, .exe, quoted or absolute paths)', () => {
  for (const c of ['codegraph prompt-hook', 'codegraph.cmd prompt-hook', 'codegraph.exe prompt-hook', '"C:\\Users\\v\\AppData\\Local\\codegraph\\current\\bin\\codegraph.cmd" prompt-hook', '/home/v/.local/bin/codegraph prompt-hook', 'npx @colbymchenry/codegraph prompt-hook']) assert.ok(isPromptHook(c), c);
  for (const c of ['codegraph serve --mcp', 'mycodegraph prompt-hook', 'echo codegraph']) assert.ok(!isPromptHook(c), c);
  const root = repo({ version: 1 });
  const home = tmp('zf-home-');
  write(root, '.claude/settings.json', JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'codegraph.cmd prompt-hook' }, { type: 'command', command: 'node mine.mjs' }] }] } }));
  const config = normalizeConfig({ addons: { codegraph: { enabled: true }, plugins: { enabled: false } } });
  const state = check(root, config, envWith(tmp('zf-empty-'), home), home);
  assert.equal(state.codegraph.promptHook, true, 'codegraph.cmd prompt-hook counts as the prompt hook');
  assert.ok(plan(state, config, { platform: 'linux', env: { PATH: '' } }).some((s) => s.fn === 'removePromptHook'));
  assert.equal(removePromptHook(root), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8')).hooks.UserPromptSubmit[0].hooks.map((h) => h.command), ['node mine.mjs'], 'the person\'s own hook stays');
});

test('a kept codegraph hook spelled for one system moves to settings.local.json in this machine\'s spelling', () => {
  const root = repo({ version: 1 });
  const home = tmp('zf-home-');
  write(root, '.claude/settings.json', JSON.stringify({ permissions: { allow: ['mcp__codegraph__*'] }, hooks: {
    UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'codegraph.cmd prompt-hook' }] }],
    PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: '"C:\\Tools\\bin\\codegraph.exe" sync --quiet', timeout: 10 }, { type: 'command', command: 'codegraph status' }] }],
  } }));
  const keep = normalizeConfig({ addons: { codegraph: { enabled: true, promptHook: true }, plugins: { enabled: false } } });
  const state = check(root, keep, envWith(tmp('zf-empty-'), home), home);
  assert.deepEqual(state.codegraph.hooks.map((h) => [h.event, !!h.osSpecific]), [['UserPromptSubmit', true], ['PostToolUse', true], ['PostToolUse', false]]);
  const step = plan(state, keep, { platform: 'linux', env: { PATH: '' } }).find((s) => s.fn === 'portableCodegraphHooks');
  assert.ok(step && step.keepPrompt === true);
  const moved = portableCodegraphHooks(root, { platform: 'linux', keepPrompt: true });
  assert.equal(moved.length, 2);
  const committed = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8'));
  assert.deepEqual(committed.hooks, { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'codegraph status' }] }] }, 'the portable hook stays committed');
  assert.deepEqual(committed.permissions.allow, ['mcp__codegraph__*']);
  const local = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.local.json'), 'utf8'));
  assert.equal(local.hooks.UserPromptSubmit[0].hooks[0].command, 'codegraph prompt-hook');
  assert.deepEqual(local.hooks.PostToolUse[0], { matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'codegraph sync --quiet', timeout: 10 }] });
  assert.match(fs.readFileSync(path.join(root, '.git/info/exclude'), 'utf8'), /^\.claude\/settings\.local\.json$/m);
  assert.deepEqual(portableCodegraphHooks(root, { platform: 'linux', keepPrompt: true }), [], 'a second run has nothing to move');
  assert.ok(!check(root, keep, envWith(tmp('zf-empty-'), home), home).codegraph.hooks.some((h) => h.osSpecific), 'nothing left for the plan to move');
  // Without promptHook the prompt hook is not moved: removePromptHook takes it, in settings.local.json too.
  assert.equal(removePromptHook(root), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.local.json'), 'utf8')).hooks.UserPromptSubmit, undefined);
  const win = repo({ version: 1 });
  write(win, '.claude/settings.json', JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: '/home/v/.local/bin/codegraph prompt-hook' }] }] } }));
  assert.deepEqual(portableCodegraphHooks(win, { platform: 'win32', keepPrompt: false }), [], 'the prompt hook is not kept: left for removePromptHook');
  portableCodegraphHooks(win, { platform: 'win32', keepPrompt: true });
  assert.equal(JSON.parse(fs.readFileSync(path.join(win, '.claude/settings.local.json'), 'utf8')).hooks.UserPromptSubmit[0].hooks[0].command, 'codegraph.cmd prompt-hook', 'codegraph\'s own Windows spelling');
});

test('a different program named rtk is reported and replaced by the real one', () => {
  const root = repo({});
  const home = tmp('zf-home-');
  const bin = tmp('zf-bin-');
  exe(bin, 'rtk', 'process.exit(1);');
  const config = normalizeConfig({ addons: { rtk: { enabled: true } } });
  const state = check(root, config, envWith(bin, home), home);
  assert.equal(state.rtk.real, false);
  const s = plan(state, config, { platform: 'linux', env: { PATH: '/usr/bin' } }).find((x) => x.kind === 'install' || x.kind === 'note');
  assert.ok(s);
});

test('rtk mode global wires RTK\'s own hook only, without the command list', () => {
  const root = repo({});
  const home = tmp('zf-home-');
  const bin = tmp('zf-bin-'); fakeTools(bin, { rtkRewrite: false });
  const config = normalizeConfig({ addons: { rtk: { enabled: true }, codegraph: { enabled: false }, plugins: { enabled: false } } });
  const steps = plan(check(root, config, envWith(bin, home), home), config, { platform: 'linux', env: envWith(bin, home) });
  assert.deepEqual(steps.map((s) => s.run), ['rtk init -g --hook-only --auto-patch']);
});

test('the Bash hook rewrites through rtk only where the project turned rtk on, whatever rtk rewrite exits with', () => {
  const bin = tmp('zf-bin-'); fakeTools(bin);
  const on = repo({ addons: { rtk: { enabled: true } } });
  const off = repo({});
  const env = { PATH: [bin, NODE_DIR].join(path.delimiter) };
  const input = (cwd, command) => ({ tool_name: 'Bash', cwd, tool_input: { command, description: 'x' } });
  assert.deepEqual(rewrite(input(on, 'git status'), env), { command: 'rtk git status', description: 'x' });
  assert.equal(rewrite(input(on, 'ls -la'), env), null, 'no rewrite: unchanged');
  assert.equal(rewrite(input(on, 'cat x'), env), null, 'stdout that is not an rtk command is ignored');
  assert.equal(rewrite(input(off, 'git status'), env), null);
  const r = run('../hooks/rtk-rewrite.mjs', { input: input(on, 'git status'), env });
  assert.equal(r.json.hookSpecificOutput.updatedInput.command, 'rtk git status');
  assert.equal(r.json.hookSpecificOutput.permissionDecision, undefined, 'the permission rules still decide');
});

test('under Codex the Bash hook rewrites nothing: Codex needs allow for updatedInput, which would approve the command', () => {
  const bin = tmp('zf-bin-'); fakeTools(bin);
  const on = repo({ addons: { rtk: { enabled: true } } });
  const env = { PATH: [bin, NODE_DIR].join(path.delimiter) };
  const r = run('../hooks/rtk-rewrite.mjs', { input: { tool_name: 'Bash', cwd: on, tool_input: { command: 'git status' } }, env: { ...env, PLUGIN_ROOT: PLUGIN, PLUGIN_DATA: bin } });
  assert.equal(r.json, null);
  assert.equal(answer({ command: 'rtk ls' }, 'codex'), null);
  assert.equal(answer({ command: 'rtk ls' }, 'claude').hookSpecificOutput.permissionDecision, undefined);
  assert.equal(answer({ command: 'rtk ls' }, 'gemini').hookSpecificOutput.permissionDecision, undefined);
});

test('cloud hook: nothing locally; the committed list alone installs nothing; with the person\'s opt-in it installs and puts them on PATH', () => {
  const root = repo({ addons: { cloud: { install: ['codegraph'] } } });
  const home = tmp('zf-home-');
  const bin = tmp('zf-bin-'); fakeTools(bin);
  const envFile = path.join(tmp('zf-env-'), 'env');
  fs.writeFileSync(envFile, '');
  assert.equal(cloudAddons(root, { ...envWith(bin, home), CLAUDE_ENV_FILE: envFile }, home), null);
  const asked = cloudAddons(root, { ...envWith(bin, home), CLAUDE_CODE_REMOTE: 'true', CLAUDE_ENV_FILE: envFile }, home);
  assert.match(asked, /suggested by this project \(codegraph\) were not installed[\s\S]*ZF_CLOUD_ADDONS=1/);
  assert.ok(!fs.existsSync(path.join(root, '.codegraph')), 'a teammate\'s cloud session runs no installer on the committed file alone');
  assert.match(cloudAddons(root, { ...envWith(bin, home), CLAUDE_CODE_REMOTE: 'true', ZF_CLOUD_ADDONS: 'rtk', CLAUDE_ENV_FILE: envFile }, home), /ready for this session: rtk\.$/, 'a list names only what this person wants; codegraph is not in it');
  assert.ok(!fs.existsSync(path.join(root, '.codegraph')));
  const note = cloudAddons(root, { ...envWith(bin, home), CLAUDE_CODE_REMOTE: 'true', ZF_CLOUD_ADDONS: '1', CLAUDE_ENV_FILE: envFile }, home);
  assert.match(note, /ready for this session: codegraph/);
  assert.ok(fs.existsSync(path.join(root, '.codegraph')));
  assert.match(fs.readFileSync(envFile, 'utf8'), /export PATH=".*\.local\/bin:\$PATH"/);
  assert.match(cloudScript(normalizeConfig({ addons: { cloud: { install: ['rtk', 'codegraph'] } } })), /CLAUDE_CODE_REMOTE[\s\S]*rtk gain[\s\S]*codegraph/);
});

test('the AGENTS.md block lists the project\'s real commands, and CLAUDE.md files import it', () => {
  const root = repo({});
  write(root, 'nx.json', '{}');
  write(root, 'pnpm-lock.yaml', '');
  write(root, 'package.json', JSON.stringify({ scripts: { build: 'nx run-many -t build', test: 'vitest', prepare: 'x' } }));
  fs.mkdirSync(path.join(root, '.codegraph'));
  const config = normalizeConfig({ commands: { fullCheck: [{ name: 'all', run: 'pnpm nx run-many -t lint test build' }], affectedChecks: ['pnpm nx affected -t lint'], lintFile: { '**/*.ts': 'pnpm eslint {file}' } }, generators: [{ name: 'component', command: 'nx g @acme:component <name>', dryRun: '--dry-run' }], addons: { codegraph: { enabled: true }, rtk: { enabled: true } } });
  const block = renderBlock(config, [], root);
  for (const rx of [/Checks before a PR: all `pnpm nx run-many -t lint test build`/, /Checks for what changed: `pnpm nx affected -t lint`/, /Workspace: Nx/, /Package scripts \(`pnpm run <name>`\): build, test\./, /New component: `nx g @acme:component <name>` \(preview with --dry-run\)/, /codegraph explore/, /compacted by RTK/]) assert.match(block, rx);
  assert.doesNotMatch(block, /prepare/);
  write(root, '.claude/CLAUDE.md', '<!-- CODEGRAPH_START -->\n');
  assert.deepEqual(ensureImport(root), ['.claude/CLAUDE.md']);
  assert.match(fs.readFileSync(path.join(root, '.claude/CLAUDE.md'), 'utf8'), /^@\.\.\/AGENTS\.md\n/);
  assert.deepEqual(ensureImport(root), [], 'once');
});

test('Atlassian MCP: v1 servers in any scope are moved to v2; a Jira or Bitbucket connection with no server gets one', async () => {
  const { atlassianServers, ATLASSIAN_V2 } = await import('../../scripts/setup/addons.mjs');
  const root = repo({ version: 1 });
  const home = tmp('zf-home-');
  write(root, '.mcp.json', JSON.stringify({ mcpServers: { atlassian: { type: 'sse', url: 'https://mcp.atlassian.com/v1/sse' } } }));
  write(home, '.claude.json', JSON.stringify({ mcpServers: { rovo: { type: 'http', url: 'https://mcp.atlassian.com/v1/mcp/authv2/' }, tok: { type: 'http', url: 'https://mcp.atlassian.com/v1/mcp', headers: { Authorization: 'Basic x' } }, fine: { type: 'http', url: ATLASSIAN_V2 }, other: { url: 'https://example.com/mcp' } }, projects: { [root]: { mcpServers: { jira: { url: 'https://mcp.atlassian.com/v1/mcp' } } } } }));
  const found = atlassianServers(root, { home, env: {} });
  assert.deepEqual(found.map((x) => `${x.scope}:${x.name}:${x.legacy}`), ['project:atlassian:true', 'local:jira:true', 'user:rovo:true', 'user:tok:true', 'user:fine:false']);
  const config = normalizeConfig({ addons: { codegraph: { enabled: false } } });
  const steps = plan({ rtk: {}, codegraph: {}, mcp: [], ffmpeg: { bin: 'ffmpeg', stale: [] }, atlassian: found }, config, { platform: 'linux', env: { PATH: '' } });
  assert.deepEqual(steps.map((s) => s.run || s.kind), [
    `claude mcp remove atlassian --scope project && claude mcp add --transport http --scope project atlassian ${ATLASSIAN_V2}`,
    `claude mcp remove jira --scope local && claude mcp add --transport http --scope local jira ${ATLASSIAN_V2}`,
    `claude mcp remove rovo --scope user && claude mcp add --transport http --scope user rovo ${ATLASSIAN_V2}`,
    'wire',
  ]);
  assert.match(steps[0].why, /switched to v2 by Atlassian on 2027-03-01; move it now.*log in again/);
  // A server with its own auth headers is moved in its file, headers kept; no secret in the plan.
  assert.deepEqual([steps[3].fn, steps[3].server], ['moveAtlassianServer', { name: 'tok', scope: 'user' }]);
  assert.match(steps[3].why, /auth headers stay.*org admin must allow API-token auth/);
  assert.doesNotMatch(JSON.stringify(steps), /Basic x/);
  const done = apply(root, [steps[3]], { home, env: {} });
  assert.equal(done[0].ok, true);
  const after = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
  assert.deepEqual(after.mcpServers.tok, { type: 'http', url: ATLASSIAN_V2, headers: { Authorization: 'Basic x' } });
  assert.equal(after.mcpServers.rovo.url, 'https://mcp.atlassian.com/v1/mcp/authv2/', 'other servers untouched');
  assert.equal(after.projects[root].mcpServers.jira.url, 'https://mcp.atlassian.com/v1/mcp');
  assert.equal(apply(root, [steps[3]], { home, env: {} })[0].ok, false, 'already moved: nothing to rewrite');
  const { moveAtlassianServer } = await import('../../scripts/setup/addons.mjs');
  write(root, '.mcp.json', JSON.stringify({ mcpServers: { atl: { type: 'sse', url: 'https://mcp.atlassian.com/v1/sse', headers: { Authorization: 'Bearer k' } } } }));
  assert.equal(moveAtlassianServer(root, { name: 'atl', scope: 'project' }, { home, env: {} }), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8')).mcpServers.atl, { type: 'http', url: ATLASSIAN_V2, headers: { Authorization: 'Bearer k' } });
  const userFile = path.join(home, '.claude.json');
  fs.chmodSync(userFile, 0o600);
  write(home, '.claude.json', JSON.stringify({ mcpServers: { tok: { type: 'http', url: 'https://mcp.atlassian.com/v1/mcp', headers: { Authorization: 'Basic x' } } } }));
  fs.chmodSync(userFile, 0o600);
  assert.equal(moveAtlassianServer(root, { name: 'tok', scope: 'user' }, { home, env: {} }), true);
  assert.equal(fs.statSync(userFile).mode & 0o777, 0o600, 'the file that holds auth headers keeps its permissions');
  assert.deepEqual(fs.readdirSync(home).filter((f) => f.includes('zf-tmp')), [], 'written through a temporary file and one rename');
  const jira = normalizeConfig({ tracker: { kind: 'jira', connection: 'mcp:atlassian' }, addons: { codegraph: { enabled: false } } });
  const add = plan({ rtk: {}, codegraph: {}, mcp: [], ffmpeg: { bin: 'ffmpeg', stale: [] }, atlassian: [] }, jira, { platform: 'linux', env: { PATH: '' } });
  assert.deepEqual(add.map((s) => s.run), [`claude mcp add --transport http --scope user atlassian ${ATLASSIAN_V2}`]);
  assert.deepEqual(plan({ rtk: {}, codegraph: {}, mcp: [], ffmpeg: { bin: 'ffmpeg', stale: [] }, atlassian: [found[4]] }, jira, { platform: 'linux', env: { PATH: '' } }), [], 'already on v2');
});

test('companion plugins are installed by setup, not declared as dependencies, and a project can skip one', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(manifest.dependencies, undefined, 'a missing or turned-off dependency makes Claude Code refuse the whole plugin');
  const root = repo({});
  const home = tmp('zf-home-');
  const plugins = path.join(home, '.claude', 'plugins'); fs.mkdirSync(plugins, { recursive: true });
  const config = normalizeConfig({ addons: { codegraph: { enabled: false } } });
  const bin = tmp('zf-bin-'); fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\n'); fs.chmodSync(path.join(bin, 'claude'), 0o755);
  const env = { PATH: bin, HOME: home };
  assert.match(plan(check(root, config, { PATH: '', HOME: home }, home), config, { only: ['plugins'], env: { PATH: '', HOME: home } })[0].why, /\/plugin install context-mode@context-mode/, 'no claude command: the steps for Claude Code itself');
  const only = (st) => plan(st, config, { only: ['plugins'], env }).map((s) => `${s.kind}:${s.run || s.why}`);
  // Marketplace known: only the install.
  fs.writeFileSync(path.join(plugins, 'known_marketplaces.json'), JSON.stringify({ 'context-mode': {} }));
  assert.deepEqual(only(check(root, config, env, home)), ['install:claude plugin install context-mode@context-mode --scope project']);
  // Installed for this project (any spelling of the folder on Windows), or for the person: nothing to do.
  fs.writeFileSync(path.join(plugins, 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'context-mode@context-mode': [{ scope: 'project', projectPath: root }] } }));
  assert.deepEqual(only(check(root, config, env, home)), []);
  fs.writeFileSync(path.join(plugins, 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'context-mode@context-mode': [{ scope: 'project', projectPath: '/elsewhere' }] } }));
  assert.equal(only(check(root, config, env, home)).length, 1, 'an install for another folder does not count');
  // zero-friction installed for this machine only (local scope): the companion goes in the same scope.
  fs.writeFileSync(path.join(plugins, 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'zero-friction@zero-friction': [{ scope: 'local', projectPath: root }] } }));
  assert.deepEqual(only(check(root, config, env, home)), ['install:claude plugin install context-mode@context-mode --scope local']);
  const skip = normalizeConfig({ addons: { plugins: { skip: ['context-mode@context-mode'] } } });
  assert.deepEqual(plan(check(root, skip, env, home), skip, { only: ['plugins'], env }), []);
  assert.match(cloudScript(normalizeConfig({ addons: { cloud: { install: ['plugins'] } } })), /claude plugin install context-mode@context-mode --scope project/);
});

test('pack MCP: a plugin in providedBy that bundles the server counts as present (Nx 24.2+ nx@nx-plugins)', () => {
  const root = repo({ stackSkills: { 'working-in-nx': ['working-in-nx'] } });
  const home = tmp('zf-home-');
  const env = { PATH: NODE_DIR, CLAUDE_CONFIG_DIR: path.join(home, '.claude') };
  const nx = (s) => s.mcp.find((m) => m.name === 'nx-mcp');
  assert.equal(nx(check(root, normalizeConfig({ stackSkills: { 'working-in-nx': ['working-in-nx'] } }), env, home))?.present, false);
  write(root, '.claude/settings.json', JSON.stringify({ enabledPlugins: { 'nx@nx-plugins': true } }));
  assert.equal(nx(check(root, normalizeConfig({ stackSkills: { 'working-in-nx': ['working-in-nx'] } }), env, home))?.present, true);
});

test('codegraph is off until the briefing\'s yes, and each install line says what it runs or accepts', () => {
  const none = { rtk: { bin: null }, codegraph: { bin: null, hooks: [] }, mcp: [], ffmpeg: { bin: 'ffmpeg', stale: [] } };
  assert.deepEqual(plan(none, normalizeConfig({ addons: { plugins: { enabled: false } } }), { platform: 'linux', env: { PATH: '' } }).filter((s) => s.addon === 'codegraph'), [], 'the default config installs no codegraph');
  const on = plan(none, normalizeConfig({ addons: { codegraph: { enabled: true }, rtk: { enabled: true }, plugins: { enabled: false } } }), { platform: 'win32', env: { PATH: '' } });
  const rtk = on.find((s) => s.addon === 'rtk' && s.kind === 'install');
  assert.match(rtk.why, /accepts the package's license agreement/);
  const cg = on.find((s) => s.addon === 'codegraph' && s.kind === 'install');
  assert.match(cg.run, /install\.ps1 \| iex/);
  assert.match(cg.why, /install script as published today[\s\S]*script policy bypassed/);
});

test('a pack entry that installs a Claude Code plugin is named as a plugin in the plan', async () => {
  const { planStackMcp, mcpKind } = await import('../../scripts/setup/addons/stack-mcp.mjs');
  const spring = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'stacks/working-in-spring-boot/stack.json'), 'utf8')).mcp;
  assert.equal(mcpKind(spring.install), 'plugin');
  const [step] = planStackMcp({ mcp: [{ name: spring.name, pack: 'working-in-spring-boot', install: spring.install, present: false, kind: 'plugin', source: 'https://cdn.spring.io/x.json' }] });
  assert.match(step.why, /a Claude Code plugin from https:\/\/cdn\.spring\.io\/x\.json, not only an MCP server/);
  assert.equal(mcpKind('claude mcp add nx-mcp -- npx nx-mcp'), 'mcp');
});
