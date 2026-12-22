#!/usr/bin/env node
// EDD for an MCP server: runs real tasks through a model that calls the server's tools, over a plain API loop
// (no agent harness, no plugins, nothing else in the context), grades each run with the project's own checker,
// and compares rounds. Layout in the project (one suite per server):
//   evals/mcp/<suite>/eval.json      { server: { command, args, cwd?, env? }, system?, systemFile?, useServerInstructions?,
//                                      check?: { command }, controls?: [{ transcript, expect: "pass" | "fail" }], maxSteps? }
//   evals/mcp/<suite>/cases/*.json   { id?, turns: ["user message", ...], expect?: [...], check?: { command }, maxSteps?, tags?: ["held-out"] }
// A check command gets {transcript} (the run as JSON: turns, tool calls with arguments and answers, final text) and
// passes with exit 0; it may print { "score": 0..1 } or { "passed": n, "total": m }. expect items are free checks:
//   { "type": "tool_used", "tool": "<name>", "min"?: n, "max"?: n }   { "type": "regex", "target": "final" | "calls", "pattern": "...", "not"?: true }
//   { "type": "max_calls", "max": n }
//
//   mcp-eval.mjs run <suite> --provider anthropic|gemini|openai --model <exact id> [--runs 5] [--cases a,b] [--label x] [--max-tokens n] [--effort low]
//   mcp-eval.mjs controls <suite>                   checks the checker: good references pass, bad ones fail
//   mcp-eval.mjs replay <suite> [--round <name>]    calls the tools again with the arguments a round recorded, against
//                                                   the current server, with no model; lists the answers that changed
//   mcp-eval.mjs compare <baseline round> <candidate round> [--suite <suite>] [--margin 0.05] [--json]
//   mcp-eval.mjs rounds <suite>
// Rounds go to <ZF_WORK_DIR or temp>/zero-friction/evals/<project>/mcp-<suite>/. Exit codes: 0 done, 1 failure or a
// checker that fails its controls, 2 usage.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { findProjectRoot } from '../lib/config.mjs';
import { McpClient } from './mcp-client.mjs';
import { makeProvider } from './providers.mjs';
import { evalsRoot, newRound, findRound, gitInfo, movingAlias, readResults, compareRounds, formatComparison } from './lib.mjs';

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

export function loadSuite(dir) {
  const file = path.join(dir, 'eval.json');
  if (!fs.existsSync(file)) throw new Error(`${dir} has no eval.json`);
  const suite = readJson(file);
  if (!suite.server?.command) throw new Error(`${file}: server.command is required`);
  const casesDir = path.join(dir, 'cases');
  const cases = fs.existsSync(casesDir) ? fs.readdirSync(casesDir).filter((f) => f.endsWith('.json')).sort().map((f) => ({ id: path.basename(f, '.json'), ...readJson(path.join(casesDir, f)) })) : [];
  for (const c of cases) if (!Array.isArray(c.turns) || !c.turns.length) throw new Error(`case ${c.id}: turns must list at least one user message`);
  return { dir: path.resolve(dir), name: path.basename(path.resolve(dir)), ...suite, cases };
}

// Free checks on a transcript. Returns the failures.
export function freeChecks(expect = [], t) {
  const fails = [];
  const calls = t.calls || [];
  for (const e of expect) {
    if (e.type === 'tool_used') {
      const n = calls.filter((c) => c.name === e.tool).length;
      if (n < (e.min ?? 1)) fails.push(`${e.tool} called ${n} time(s), expected at least ${e.min ?? 1}`);
      if (e.max !== undefined && n > e.max) fails.push(`${e.tool} called ${n} time(s), expected at most ${e.max}`);
    } else if (e.type === 'regex') {
      const text = e.target === 'calls' ? JSON.stringify(calls) : t.final || '';
      const hit = new RegExp(e.pattern, e.flags || '').test(text);
      if (hit === !!e.not) fails.push(`${e.target || 'final'} ${e.not ? 'matches' : 'does not match'} /${e.pattern}/`);
    } else if (e.type === 'max_calls') {
      if (calls.length > e.max) fails.push(`${calls.length} tool calls, expected at most ${e.max}`);
    } else fails.push(`unknown check type ${e.type}`);
  }
  return fails;
}

const quote = (s) => (process.platform === 'win32' ? `"${s}"` : `'${String(s).replace(/'/g, `'\\''`)}'`);

// Runs a check command on a transcript file. Score: the printed score, or passed/total, or 1/0 from the exit code.
export function runCheck(command, transcriptFile, cwd) {
  const r = spawnSync(command.replace(/\{transcript\}/g, quote(transcriptFile)), { cwd, shell: true, encoding: 'utf8', timeout: 300000 });
  let out = null;
  try { out = JSON.parse(String(r.stdout).trim().split('\n').pop()); } catch {}
  const passed = r.status === 0;
  let score = passed ? 1 : 0;
  if (out && Number.isFinite(out.score)) score = out.score;
  else if (out && Number.isFinite(out.passed) && out.total) score = out.passed / out.total;
  return { passed, score, details: out?.details ?? null, stderr: String(r.stderr || '').trim().slice(-800) };
}

export function checkControls(suite, root) {
  const controls = suite.controls || [];
  if (!controls.length || !suite.check?.command) return { trusted: null, results: [], note: 'no controls: the checker was not tested against a known good and a known bad result' };
  const results = controls.map((c) => {
    const file = path.resolve(suite.dir, c.transcript);
    const r = runCheck(suite.check.command, file, root);
    return { transcript: c.transcript, expect: c.expect, passed: r.passed, ok: (c.expect === 'fail') !== r.passed };
  });
  const kinds = new Set(controls.map((c) => c.expect));
  const note = kinds.size < 2 ? 'controls need at least one known good (pass) and one known bad (fail) result' : '';
  return { trusted: results.every((r) => r.ok) && kinds.size === 2, results, note };
}

// One run of one case: a fresh server process, the scripted user turns, the model's tool calls until it stops.
export async function runCase({ suite, kase, provider, root, maxSteps = 30, now = () => Date.now() }) {
  const t0 = now();
  const client = new McpClient({ command: suite.server.command, args: suite.server.args || [], cwd: path.resolve(root, suite.server.cwd || '.'), env: suite.server.env || {} });
  const transcript = { case: kase.id, turns: kase.turns, calls: [], steps: 0, final: '', usage: { input: 0, output: 0, cacheRead: 0 } };
  try {
    const info = await client.init();
    const tools = await client.tools();
    let system = suite.system || '';
    if (suite.systemFile) system = fs.readFileSync(path.resolve(suite.dir, suite.systemFile), 'utf8');
    if (suite.useServerInstructions !== false && info?.instructions) system = [info.instructions, system].filter(Boolean).join('\n\n');
    provider.start({ system, tools });
    for (const turn of kase.turns) {
      provider.user(turn);
      for (let i = 0; i < (kase.maxSteps || suite.maxSteps || maxSteps); i++) {
        const s = await provider.step();
        transcript.steps++;
        for (const k of ['input', 'output', 'cacheRead']) transcript.usage[k] += s.usage[k] || 0;
        if (s.text) transcript.final = s.text;
        if (!s.calls.length) break;
        const answers = [];
        for (const c of s.calls) {
          const r = await client.call(c.name, c.args);
          transcript.calls.push({ turn: kase.turns.indexOf(turn), name: c.name, args: c.args, result: r.content, isError: r.isError });
          answers.push({ id: c.id, name: c.name, content: r.content, isError: r.isError });
        }
        provider.results(answers);
      }
    }
  } catch (e) { transcript.error = e.message; }
  finally { await client.close(); }
  transcript.ms = now() - t0;
  return transcript;
}

export function grade(suite, kase, transcript, file, root) {
  const fails = freeChecks(kase.expect, transcript);
  const command = kase.check?.command || suite.check?.command;
  let check = null;
  if (command && !transcript.error) check = runCheck(command, file, root);
  const score = transcript.error ? 0 : check ? (fails.length ? 0 : check.score) : fails.length ? 0 : 1;
  return { passed: !transcript.error && !fails.length && (!check || check.passed), score, fails, check };
}

async function cmdRun(suite, root, flags) {
  const model = flags.model;
  const providerName = flags.provider || 'anthropic';
  if (!model && providerName !== 'scripted') throw Object.assign(new Error('--model <exact model id> is required'), { usage: true });
  const runs = Number(flags.runs || 5);
  const only = list(flags.cases);
  const cases = suite.cases.filter((c) => !only.length || only.includes(c.id));
  if (!cases.length) throw new Error('No case to run.');
  const controls = checkControls(suite, root);
  if (controls.trusted === false) { console.error('The checker failed its controls (a good reference failed or a bad one passed); fix it before measuring.'); for (const r of controls.results) console.error(`  ${r.transcript}: expected ${r.expect}, ${r.passed ? 'passed' : 'failed'}`); process.exit(1); }
  const roundsDir = evalsRoot(root, `mcp-${suite.name}`);
  const out = newRound(roundsDir, flags.label);
  const info = gitInfo(root);
  const results = { suite: suite.name, provider: providerName, model: model || 'scripted', date: new Date().toISOString(), ...info, runsPerCase: runs, controls, runs: [] };
  if (movingAlias(model)) console.error(`warning: ${model} is a name that moves to newer models; pin the exact version so rounds compare the same model.`);
  if (info.dirty) console.error('warning: uncommitted changes; the round records them as such.');
  const budget = Number(flags['max-tokens'] || Infinity);
  let spent = 0;
  for (const kase of cases) {
    for (let n = 1; n <= runs; n++) {
      if (spent >= budget) { console.error(`Token budget reached (${spent}); stopping.`); break; }
      const provider = makeProvider(providerName, { model, effort: flags.effort });
      const t = await runCase({ suite, kase, provider, root });
      const file = path.join(out, 'runs', `${kase.id}-${n}.json`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(t, null, 2));
      const g = grade(suite, kase, t, file, root);
      const tokens = t.usage.input + t.usage.output;
      spent += tokens;
      results.runs.push({ case: kase.id, run: n, passed: g.passed, score: g.score, tokens, cacheRead: t.usage.cacheRead, calls: t.calls.length, toolErrors: t.calls.filter((c) => c.isError).length, steps: t.steps, ms: t.ms, heldOut: (kase.tags || []).includes('held-out'), ...(t.error ? { error: t.error } : {}), ...(g.fails.length ? { fails: g.fails } : {}) });
      console.log(`${kase.id} #${n}: ${g.passed ? 'pass' : 'fail'} score ${g.score.toFixed(2)} · ${t.calls.length} calls · ${tokens} tokens${t.error ? ` · error: ${t.error}` : ''}`);
    }
  }
  results.tokens = spent;
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`round: ${out}`);
}

// Replay: no model, so it is free. It shows which tool answers the new code changes for the calls a model made,
// which catches regressions in the server; it cannot show whether a model would now call the tools differently.
async function cmdReplay(suite, root, flags) {
  const round = findRound(evalsRoot(root, `mcp-${suite.name}`), flags.round);
  const dir = path.join(round, 'runs');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];
  const report = [];
  for (const f of files) {
    const t = readJson(path.join(dir, f));
    if (!t.calls?.length) continue;
    const client = new McpClient({ command: suite.server.command, args: suite.server.args || [], cwd: path.resolve(root, suite.server.cwd || '.'), env: suite.server.env || {} });
    const changed = [];
    try {
      await client.init();
      for (const [i, c] of t.calls.entries()) {
        const r = await client.call(c.name, c.args);
        if (r.content !== c.result || r.isError !== c.isError) changed.push({ index: i, name: c.name, was: String(c.result).slice(0, 200), now: String(r.content).slice(0, 200), errorWas: c.isError, errorNow: r.isError, lengthWas: String(c.result).length, lengthNow: String(r.content).length });
      }
    } finally { await client.close(); }
    report.push({ run: f, calls: t.calls.length, changed });
  }
  if (flags.json) { console.log(JSON.stringify({ round, report }, null, 2)); return; }
  const total = report.reduce((n, r) => n + r.calls, 0);
  const diff = report.reduce((n, r) => n + r.changed.length, 0);
  console.log(`Replayed ${total} call(s) from ${report.length} run(s) of ${path.basename(round)}: ${diff} answer(s) changed.`);
  for (const r of report) for (const c of r.changed.slice(0, 5)) console.log(`  ${r.run} #${c.index} ${c.name}: ${c.errorWas !== c.errorNow ? `error ${c.errorWas} → ${c.errorNow}; ` : ''}${c.lengthWas} → ${c.lengthNow} chars`);
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const [cmd, a, b] = _;
  const root = findProjectRoot(flags.root || process.cwd());
  const usage = 'Usage: mcp-eval.mjs run <suite> --provider <p> --model <id> [--runs 5] | controls <suite> | replay <suite> [--round r] | compare <base> <cand> [--suite s] | rounds <suite>';
  try {
    if (cmd === 'run') { if (!a) throw Object.assign(new Error(usage), { usage: true }); await cmdRun(loadSuite(path.resolve(a)), root, flags); }
    else if (cmd === 'controls') {
      const r = checkControls(loadSuite(path.resolve(a || '.')), root);
      if (flags.json) console.log(JSON.stringify(r, null, 2));
      else { for (const x of r.results) console.log(`${x.ok ? 'ok  ' : 'FAIL'} ${x.transcript}: expected ${x.expect}, ${x.passed ? 'passed' : 'failed'}`); if (r.note) console.log(r.note); }
      process.exit(r.trusted === false ? 1 : 0);
    } else if (cmd === 'replay') await cmdReplay(loadSuite(path.resolve(a || '.')), root, flags);
    else if (cmd === 'compare') {
      if (!a || !b) throw Object.assign(new Error(usage), { usage: true });
      const dir = flags.suite ? evalsRoot(root, `mcp-${path.basename(path.resolve(flags.suite))}`) : '.';
      const cmp = compareRounds(readResults(findRound(dir, a)), readResults(findRound(dir, b)), { margin: Number(flags.margin ?? 0.05) });
      console.log(flags.json ? JSON.stringify(cmp, null, 2) : formatComparison(cmp));
    } else if (cmd === 'rounds') {
      const dir = evalsRoot(root, `mcp-${path.basename(path.resolve(a || '.'))}`);
      for (const r of fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => d !== 'LATEST').sort() : []) {
        const f = path.join(dir, r, 'results.json');
        const res = fs.existsSync(f) ? readJson(f) : null;
        console.log(`${r}  ${res ? `${res.model} · ${res.commit}${res.dirty ? ' (dirty)' : ''} · ${res.runs.length} runs` : 'unfinished'}`);
      }
    } else { console.error(usage); process.exit(2); }
  } catch (e) { console.error(e.usage ? e.message : `error: ${e.message}`); process.exit(e.usage ? 2 : 1); }
}
