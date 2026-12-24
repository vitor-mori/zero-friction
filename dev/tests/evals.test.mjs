import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp } from './helpers.mjs';
import { median, passHatK, pairedBootstrap, verdict, compareRounds, movingAlias, formatComparison } from '../../scripts/evals/lib.mjs';
import { freeChecks, loadSuite, runCase } from '../../scripts/evals/mcp-eval.mjs';
import { anthropic, gemini, openai } from '../../scripts/evals/providers.mjs';
import { McpClient } from '../../scripts/evals/mcp-client.mjs';

// A tiny stdio MCP server: forms_add stores a field, forms_done returns them. VERSION=2 changes one answer.
const SERVER = `
const readline = require('readline');
const fields = [];
const rl = readline.createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
rl.on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, instructions: 'Build forms with forms_add then forms_done.' } });
  if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { tools: [
    { name: 'forms_add', description: 'Add a field', inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] } },
    { name: 'forms_done', description: 'Finish', inputSchema: { type: 'object', properties: {} } } ] } });
  if (m.method === 'tools/call') {
    const a = m.params.arguments || {};
    if (m.params.name === 'forms_add') {
      if (!a.key) return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'key is required; pass { key: "<name>" }' }], isError: true } });
      fields.push(a.key);
      return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: process.env.VERSION === '2' ? 'added ' + a.key + ' (v2)' : 'added ' + a.key }] } });
    }
    if (m.params.name === 'forms_done') return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ fields }) }] } });
  }
  send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no such method' } });
});`;

// Checker: passes when the last forms_done answer has the field "email".
const CHECK = `
const t = JSON.parse(require('fs').readFileSync(process.argv[2], 'utf8'));
const done = t.calls.filter((c) => c.name === 'forms_done').pop();
const fields = done ? JSON.parse(done.result).fields : [];
console.log(JSON.stringify({ passed: fields.includes('email') ? 1 : 0, total: 1 }));
process.exit(fields.includes('email') ? 0 : 1);`;

function suiteRepo() {
  const root = repo({ version: 1 });
  write(root, 'tools/server.cjs', SERVER);
  write(root, 'evals/mcp/forms/check.cjs', CHECK);
  write(root, 'evals/mcp/forms/eval.json', JSON.stringify({ server: { command: 'node', args: ['tools/server.cjs'] }, check: { command: 'node evals/mcp/forms/check.cjs {transcript}' },
    controls: [{ transcript: 'controls/good.json', expect: 'pass' }, { transcript: 'controls/bad.json', expect: 'fail' }] }));
  write(root, 'evals/mcp/forms/controls/good.json', JSON.stringify({ calls: [{ name: 'forms_done', result: '{"fields":["email"]}' }] }));
  write(root, 'evals/mcp/forms/controls/bad.json', JSON.stringify({ calls: [{ name: 'forms_done', result: '{"fields":[]}' }] }));
  write(root, 'evals/mcp/forms/cases/email.json', JSON.stringify({ turns: ['Make a form with an email field.'], expect: [{ type: 'tool_used', tool: 'forms_done' }, { type: 'max_calls', max: 4 }] }));
  const script = write(root, 'script.json', JSON.stringify([{ text: 'adding', calls: [{ name: 'forms_add', args: { key: 'email' } }] }, { calls: [{ name: 'forms_done' }] }, { text: 'Done: email.' }]));
  return { root, script };
}

test('statistics: median, pass^k, paired bootstrap and the verdict against a margin', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(passHatK(4, 3, 3), 0.25);
  assert.equal(passHatK(2, 2, 3), null);
  const base = { a: [1, 1, 0], b: [0, 0, 1], c: [1, 0, 1] };
  const same = pairedBootstrap(base, base);
  assert.equal(same.diff, 0);
  assert.equal(verdict(same, 0.05), 'not-worse');
  const better = pairedBootstrap(base, { a: [1, 1, 1], b: [1, 1, 1], c: [1, 1, 1] });
  assert.ok(better.low > 0); assert.equal(verdict(better), 'better');
  const worse = pairedBootstrap({ a: [1], b: [1], c: [1] }, { a: [0], b: [0], c: [0] });
  assert.equal(verdict(worse), 'worse');
  assert.ok(movingAlias('gemini-flash-latest')); assert.ok(movingAlias('haiku')); assert.ok(!movingAlias('claude-haiku-5-5'));
});

test('compareRounds keeps held-out cases out of the verdict and warns about models, dirty trees and few runs', () => {
  const runs = (scores, held) => scores.flatMap(([c, xs]) => xs.map((s, i) => ({ case: c, run: i + 1, score: s, passed: s === 1, tokens: 100, heldOut: c === held })));
  const base = { model: 'gemini-flash-latest', commit: 'a', dirty: true, runs: runs([['x', [1, 0, 1]], ['h', [1, 1, 1]]], 'h') };
  const cand = { model: 'claude-haiku-5-5', commit: 'b', dirty: false, runs: runs([['x', [1, 1, 1]], ['h', [0, 0, 0]]], 'h') };
  const cmp = compareRounds(base, cand);
  assert.equal(cmp.ci.cases, 1, 'the held-out case is reported but not tuned against');
  assert.ok(cmp.rows.find((r) => r.case === 'h').heldOut);
  const w = cmp.warnings.join('\n');
  assert.match(w, /moves to newer models/); assert.match(w, /uncommitted/); assert.match(w, /different models/); assert.match(w, /too few to decide/);
  assert.match(formatComparison(cmp), /\| h \(held out\)/);
});

test('free checks: tool_used, regex and max_calls', () => {
  const t = { final: 'Done: email.', calls: [{ name: 'forms_add', args: { key: 'email' } }, { name: 'forms_done' }] };
  assert.deepEqual(freeChecks([{ type: 'tool_used', tool: 'forms_done' }, { type: 'regex', pattern: 'email' }, { type: 'regex', target: 'calls', pattern: 'phone', not: true }, { type: 'max_calls', max: 2 }], t), []);
  assert.equal(freeChecks([{ type: 'tool_used', tool: 'forms_add', max: 0 }, { type: 'max_calls', max: 1 }], t).length, 2);
});

test('runCase drives a real stdio server with scripted turns and records calls, answers and usage', async () => {
  const { root, script } = suiteRepo();
  process.env.ZF_EVAL_SCRIPT = script;
  const { makeProvider } = await import('../../scripts/evals/providers.mjs');
  const suite = loadSuite(path.join(root, 'evals/mcp/forms'));
  const t = await runCase({ suite, kase: suite.cases[0], provider: makeProvider('scripted'), root });
  delete process.env.ZF_EVAL_SCRIPT;
  assert.equal(t.error, undefined);
  assert.deepEqual(t.calls.map((c) => c.name), ['forms_add', 'forms_done']);
  assert.equal(t.calls[1].result, '{"fields":["email"]}');
  assert.equal(t.final, 'Done: email.');
  assert.equal(t.usage.input, 300);
});

// A stateless server on spec 2026-07-28: no initialize, server/discover, and the version in each request's _meta.
const MODERN_SERVER = `
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const ONLY = process.env.ONLY || '2026-07-28';
rl.on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  const v = m.params && m.params._meta && m.params._meta['io.modelcontextprotocol/protocolVersion'];
  if (!v) return send({ jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'missing _meta protocolVersion' } });
  if (v !== ONLY) return send({ jsonrpc: '2.0', id: m.id, error: { code: -32022, message: 'Unsupported protocol version', data: { supported: [ONLY], requested: v } } });
  if (m.method === 'server/discover') return send({ jsonrpc: '2.0', id: m.id, result: { resultType: 'complete', supportedVersions: [ONLY], capabilities: { tools: {} }, instructions: 'modern server' } });
  if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { resultType: 'complete', tools: [{ name: 'ping', inputSchema: { type: 'object' } }] } });
  if (m.method === 'tools/call') return send({ jsonrpc: '2.0', id: m.id, result: { resultType: 'complete', content: [{ type: 'text', text: 'pong ' + v }] } });
  send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no such method' } });
});`;

test('the MCP client probes with server/discover and falls back to initialize on a legacy server', async () => {
  const dir = tmp('zf-mcp-');
  fs.writeFileSync(path.join(dir, 'modern.cjs'), MODERN_SERVER);
  fs.writeFileSync(path.join(dir, 'legacy.cjs'), SERVER);
  const modern = new McpClient({ command: process.execPath, args: [path.join(dir, 'modern.cjs')], cwd: dir, timeoutMs: 5000 });
  try {
    assert.equal((await modern.init()).instructions, 'modern server');
    assert.equal(modern.era, 'modern');
    assert.deepEqual((await modern.tools()).map((t) => t.name), ['ping']);
    assert.equal((await modern.call('ping', {})).content, 'pong 2026-07-28', 'every request carries the version in _meta');
  } finally { await modern.close(); }
  const legacy = new McpClient({ command: process.execPath, args: [path.join(dir, 'legacy.cjs')], cwd: dir, timeoutMs: 5000 });
  try {
    assert.match((await legacy.init()).instructions, /forms_add/);
    assert.equal(legacy.era, 'legacy');
    assert.deepEqual((await legacy.tools()).map((t) => t.name), ['forms_add', 'forms_done']);
  } finally { await legacy.close(); }
  // A modern server that names only a version this client does not speak fails with a clear message.
  const newer = new McpClient({ command: process.execPath, args: [path.join(dir, 'modern.cjs')], cwd: dir, env: { ONLY: '2099-01-01' }, timeoutMs: 5000 });
  try { await assert.rejects(newer.init(), /supports only 2099-01-01/); } finally { await newer.close(); }
});

test('mcp-eval run, controls, replay and compare end to end with the scripted provider', () => {
  const { root, script } = suiteRepo();
  const work = tmp('zf-work-');
  const env = { ZF_WORK_DIR: work, ZF_EVAL_SCRIPT: script };
  const suite = path.join(root, 'evals/mcp/forms');
  const c = run('evals/mcp-eval.mjs', { cwd: root, env, args: ['controls', suite] });
  assert.equal(c.code, 0, c.stdout + c.stderr);
  const r1 = run('evals/mcp-eval.mjs', { cwd: root, env, args: ['run', suite, '--provider', 'scripted', '--runs', '2', '--label', 'base'] });
  assert.equal(r1.code, 0, r1.stderr);
  assert.match(r1.stdout, /email #2: pass score 1\.00 · 2 calls/);
  const roundsDir = path.join(work, 'evals', path.basename(root), 'mcp-forms');
  const base = fs.readFileSync(path.join(roundsDir, 'LATEST'), 'utf8').trim();
  const res = JSON.parse(fs.readFileSync(path.join(roundsDir, base, 'results.json'), 'utf8'));
  assert.equal(res.controls.trusted, true);
  assert.equal(res.runs.length, 2);

  // The server changes one answer: replay shows it without any model.
  const ev = JSON.parse(fs.readFileSync(path.join(suite, 'eval.json'), 'utf8'));
  ev.server.env = { VERSION: '2' };
  fs.writeFileSync(path.join(suite, 'eval.json'), JSON.stringify(ev));
  const rp = run('evals/mcp-eval.mjs', { cwd: root, env, args: ['replay', suite] });
  assert.match(rp.stdout, /Replayed 4 call\(s\) from 2 run\(s\) of .*: 2 answer\(s\) changed/);

  const r2 = run('evals/mcp-eval.mjs', { cwd: root, env, args: ['run', suite, '--provider', 'scripted', '--runs', '2', '--label', 'cand'] });
  assert.equal(r2.code, 0);
  const cand = fs.readFileSync(path.join(roundsDir, 'LATEST'), 'utf8').trim();
  const cmp = run('evals/mcp-eval.mjs', { cwd: root, env, args: ['compare', base, cand, '--suite', suite, '--json'] });
  assert.equal(cmp.json.verdict, 'not-worse');
  assert.match(cmp.json.warnings.join(' '), /too few to decide/);
});

test('a checker that fails its controls stops the round before any model call', () => {
  const { root, script } = suiteRepo();
  write(root, 'evals/mcp/forms/controls/bad.json', JSON.stringify({ calls: [{ name: 'forms_done', result: '{"fields":["email"]}' }] }));
  const r = run('evals/mcp-eval.mjs', { cwd: root, env: { ZF_WORK_DIR: tmp('zf-work-'), ZF_EVAL_SCRIPT: script }, args: ['run', path.join(root, 'evals/mcp/forms'), '--provider', 'scripted'] });
  assert.equal(r.code, 1); assert.match(r.stderr, /failed its controls/);
});

test('providers build the documented request shapes and read tool calls and usage back', async () => {
  const seen = [];
  const fake = (reply) => async (url, init) => { seen.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return { ok: true, text: async () => JSON.stringify(reply) }; };
  const tools = [{ name: 'forms_add', description: 'Add', inputSchema: { type: 'object', properties: { key: { type: 'string' } } } }];

  const a = anthropic({ model: 'claude-haiku-5-5', env: { ANTHROPIC_API_KEY: 'k' }, fetchImpl: fake({ content: [{ type: 'text', text: 'ok' }, { type: 'tool_use', id: 't1', name: 'forms_add', input: { key: 'email' } }], stop_reason: 'tool_use', usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 5 } }) });
  a.start({ system: 'S', tools }); a.user('hi');
  const s = await a.step();
  assert.deepEqual(s.calls, [{ id: 't1', name: 'forms_add', args: { key: 'email' } }]);
  assert.deepEqual(s.usage, { input: 100, output: 5, cacheRead: 90 });
  assert.equal(seen[0].headers['anthropic-version'], '2026-10-21');
  assert.deepEqual(seen[0].body.tools[0].cache_control, { type: 'ephemeral' });
  assert.equal(seen[0].body.temperature, undefined);

  const g = gemini({ model: 'gemini-2.5-flash', env: { GEMINI_API_KEY: 'k' }, fetchImpl: fake({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'forms_add', args: { key: 'email' } } }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 4 } }) });
  g.start({ system: 'S', tools }); g.user('hi');
  const gs = await g.step();
  assert.equal(gs.calls[0].name, 'forms_add');
  assert.match(seen[1].url, /models\/gemini-2\.5-flash:generateContent$/);
  assert.ok(seen[1].body.tools[0].functionDeclarations[0].parametersJsonSchema);

  const o = openai({ model: 'gpt-x', env: { OPENAI_API_KEY: 'k' }, fetchImpl: fake({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'forms_add', arguments: '{"key":"email"}' } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 7, completion_tokens: 3 } }) });
  o.start({ system: 'S', tools }); o.user('hi');
  const os = await o.step();
  assert.deepEqual(os.calls[0].args, { key: 'email' });
  assert.throws(() => anthropic({ model: 'x', env: {} }), /ANTHROPIC_API_KEY/);
});
