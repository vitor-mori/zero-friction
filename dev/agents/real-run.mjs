#!/usr/bin/env node
// Runs the real Codex and Gemini CLI with this plugin against local model servers (mocks.mjs), in a project where
// the plugin's four main hooks have something to stop: a frozen file, a file the lint refuses and a change the exit
// checks fail. Proves that the hooks run in each CLI and that their answers reach the model.
// Needs `codex` and/or `gemini` on PATH; a CLI that is missing is skipped. Writes only to the work folder.
// Usage: node dev/agents/real-run.mjs [codex] [gemini]
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { workRoot } from '../evals/workdir.mjs';
import * as mocks from './mocks.mjs';

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LINT = "const s=require('fs').readFileSync(process.argv[2],'utf8'); if(s.includes('BAD')){console.error('found BAD in '+process.argv[2]);process.exit(1)}";
const CHECK = "const fs=require('fs'); const bad=process.argv.slice(2).filter(f=>fs.existsSync(f)&&fs.readFileSync(f,'utf8').includes('TYPEERR')); if(bad.length){console.error('type error in '+bad.join(','));process.exit(1)}";

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });
function project(dir) {
  fs.mkdirSync(path.join(dir, 'tools'), { recursive: true }); fs.mkdirSync(path.join(dir, '.zero-friction'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tools', 'lint.cjs'), LINT); fs.writeFileSync(path.join(dir, 'tools', 'check.cjs'), CHECK);
  fs.writeFileSync(path.join(dir, '.zero-friction', 'config.json'), JSON.stringify({ commands: { lintFile: { '**/*.js': 'node tools/lint.cjs {file}' }, formatFile: {}, affectedChecks: ['node tools/check.cjs {files}'] }, maxGateAttempts: 2, paths: { frozen: ['frozen.js'] } }, null, 2));
  fs.writeFileSync(path.join(dir, 'frozen.js'), 'old\n');
  sh(dir, 'init', '-q', '-b', 'main'); sh(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'empty');
  sh(dir, 'add', '-A'); sh(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'init'); sh(dir, 'checkout', '-q', '-b', 'work');
}

function runCli(cmd, args, { cwd, env }) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => p.kill('SIGKILL'), 180000);
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

const baseEnv = () => { const e = { ...process.env }; for (const k of ['CLAUDE_CODE_REMOTE', 'CLAUDE_PLUGIN_ROOT', 'ZF_PLUGIN_ROOT', 'PLUGIN_ROOT', 'ZF_AGENT']) delete e[k]; return e; };

function verdict(name, dir, said, extra = {}) {
  const has = (re) => re.test(said);
  const checks = {
    'session start reached the model': has(/zero-friction base rules/),
    'plugin folder named for skills': has(new RegExp(`In this ${name === 'codex' ? 'Codex' : 'Gemini CLI'} session`)),
    'write guard kept frozen.js': fs.readFileSync(path.join(dir, 'frozen.js'), 'utf8') === 'old\n' && has(/frozen\.js is frozen/),
    'lint answer reached the model': has(/found BAD in src\/a\.js/),
    'exit checks sent the model back': has(/Checks failed on the files you changed \(attempt 1 of 2\)/),
    ...extra,
  };
  return checks;
}

async function codex(base) {
  const home = path.join(base, 'codex-home'); const dir = path.join(base, 'codex-project');
  fs.mkdirSync(home, { recursive: true }); project(dir);
  const env = { ...baseEnv(), CODEX_HOME: home, MOCK_KEY: 'x' };
  for (const args of [['plugin', 'marketplace', 'add', PLUGIN], ['plugin', 'add', 'zero-friction@zero-friction']]) {
    const r = spawnSync('codex', args, { env, encoding: 'utf8' });
    if (r.status !== 0) return { error: `codex ${args.join(' ')}: ${r.stderr || r.stdout}` };
  }
  const server = await mocks.openai([
    [{ type: 'custom_tool_call', name: 'apply_patch', call_id: 'c1', input: '*** Begin Patch\n*** Update File: frozen.js\n@@\n-old\n+new\n*** End Patch\n' }],
    [{ type: 'custom_tool_call', name: 'apply_patch', call_id: 'c2', input: '*** Begin Patch\n*** Add File: src/a.js\n+BAD TYPEERR\n*** End Patch\n' }],
    [{ type: 'message', role: 'assistant', id: 'm1', content: [{ type: 'output_text', text: 'done' }] }],
  ]);
  const r = await runCli('codex', ['exec', '--dangerously-bypass-hook-trust', '--dangerously-bypass-approvals-and-sandbox', '-m', 'gpt-5.5', '-c', 'model_provider=mock', '-c', `model_providers.mock={name="mock",base_url="http://127.0.0.1:${server.port}/v1",wire_api="responses",env_key="MOCK_KEY"}`, 'go'], { cwd: dir, env });
  server.close();
  const said = server.requests.map((q) => q.body).join('\n');
  fs.writeFileSync(path.join(base, 'codex.log'), r.out);
  return verdict('codex', dir, said, { 'skills listed': /zero-friction:delivering/.test(said) });
}

async function gemini(base) {
  const home = path.join(base, 'gemini-home'); const dir = path.join(base, 'gemini-project');
  fs.mkdirSync(path.join(home, '.gemini'), { recursive: true }); project(dir);
  fs.writeFileSync(path.join(home, '.gemini', 'settings.json'), JSON.stringify({ security: { auth: { selectedType: 'gemini-api-key' } }, hooksConfig: { enabled: true }, general: { disableAutoUpdate: true }, telemetry: { enabled: false } }));
  const env = { ...baseEnv(), HOME: home, USERPROFILE: home, GEMINI_API_KEY: 'x' };
  const b = spawnSync(process.execPath, [path.join(PLUGIN, 'scripts', 'setup', 'gemini-extension.mjs'), 'build', '--dir', path.join(home, 'ext', 'zero-friction'), '--link'], { env, encoding: 'utf8' });
  if (b.status !== 0) return { error: `gemini-extension build --link: ${b.stdout}${b.stderr}` };
  const server = await mocks.gemini([
    [{ functionCall: { name: 'write_file', args: { file_path: path.join(dir, 'frozen.js'), content: 'new\n' } } }],
    [{ functionCall: { name: 'write_file', args: { file_path: path.join(dir, 'src', 'a.js'), content: 'BAD TYPEERR\n' } } }],
    [{ text: 'done' }],
  ]);
  const r = await runCli('gemini', ['--skip-trust', '--yolo', '-m', 'gemini-2.5-flash', '-p', 'go'], { cwd: dir, env: { ...env, GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${server.port}` } });
  server.close();
  fs.writeFileSync(path.join(base, 'gemini.log'), r.out);
  const said = server.requests.map((q) => q.body).join('\n') + r.out;
  return verdict('gemini', dir, said, { 'skills in the extension': ((l) => /writing-specs/.test(`${l.stdout}${l.stderr}`))(spawnSync('gemini', ['extensions', 'list'], { env, encoding: 'utf8' })) });
}

const want = process.argv.slice(2).length ? process.argv.slice(2) : ['codex', 'gemini'];
const base = path.join(workRoot(), 'agents', new Date().toISOString().replace(/[:.]/g, '-'));
fs.mkdirSync(base, { recursive: true });
let failed = false;
for (const name of want) {
  const onPath = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], { stdio: 'ignore' }).status === 0;
  if (!onPath) { console.log(`${name}: skipped (not on PATH)`); continue; }
  const r = await (name === 'codex' ? codex : gemini)(base);
  if (r.error) { console.log(`${name}: ${r.error}`); failed = true; continue; }
  for (const [check, ok] of Object.entries(r)) { console.log(`${name}  ${ok ? 'ok  ' : 'FAIL'}  ${check}`); if (!ok) failed = true; }
}
console.log(`Logs: ${base}`);
process.exit(failed ? 1 : 0);
