#!/usr/bin/env node
// EDD for a project's own skills (.claude/skills/<name>): cases written with the skill, run through `claude -p`
// with and without it (or against an older version), graded with free checks first.
//   evals/skills/<name>/cases/<case>/prompt.md     front matter (tags, runs, max_turns, allowed_tools) + the request
//   evals/skills/<name>/cases/<case>/graders/*.md  one check each; types:
//     skill_triggered  { expect: true | false }      the skill was loaded (Skill tool, or its SKILL.md read)
//     regex            { pattern, flags?, match?: contains | not_contains, target?: last_message | trace }
//     tool_used        { tool, min?, max? }
//     file_exists      { path, exists?: true | false }   glob relative to the workspace
//     shell            { run }                           a command in the workspace that must exit 0
//     llm              body = criteria; graded with --judge-model through the Anthropic API, skipped without it
//
// <name> is a project skill (.claude/skills/<name>), a library's usage skill (skills/<name>) or a path to the folder.
//   skill-evals.mjs init <name> [--force]       cases from the skill's Examples (should trigger and meet the
//                                               acceptance) and its "Not for" list (near misses to write), plus one held-out case
//   skill-evals.mjs run <name> --model <exact id> [--runs 3] [--baseline none|<git ref>] [--cases a,b] [--label x]
//                                               [--max-budget-usd 0.5] [--judge-model <id>] [--keep]
//                                               [--plugins-on a@b,c@d] [--core-rules on|off]
//   skill-evals.mjs compare <baseline round> <candidate round> --skill <name> [--margin 0.05] [--json]
//   skill-evals.mjs rounds <name>
// Each run uses a fresh git worktree, project settings only (--setting-sources project), so the person's own plugins
// and memory stay out of the measurement, and the plugins in evals.pluginsOff (context-mode by default, plus
// any style plugins the person lists) are turned off in every arm with --settings; evals.coreRules false (or
// --core-rules off) leaves out zero-friction's base rules. Rounds go to <ZF_WORK_DIR or temp>/zero-friction/evals/<project>/skill-<name>/.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { findProjectRoot, loadConfig } from '../lib/config.mjs';
import { git as runGit, spawnCmd } from '../lib/run.mjs';
import { matches } from '../lib/glob.mjs';
import { frontmatter } from '../friction/lint-skill.mjs';
import { evalsRoot, newRound, findRound, gitInfo, movingAlias, readResults, compareRounds, formatComparison, mean, runSetup } from './lib.mjs';
import { anthropic } from './providers.mjs';

export const PLACEHOLDER = '<!-- write:';

// A project skill (.claude/skills/<name>), a library's usage skill (skills/<name>, shipped with the package) or a path.
export function skillDir(root, name) {
  for (const d of [path.join(root, '.claude', 'skills', name), path.join(root, 'skills', name), path.resolve(root, name)]) if (fs.existsSync(path.join(d, 'SKILL.md'))) return d;
  return path.join(root, '.claude', 'skills', name);
}
const skillName = (name) => path.basename(String(name).replace(/[\\/]+$/, ''));
const casesDir = (root, name) => path.join(root, 'evals', 'skills', skillName(name), 'cases');

// The numbered Examples of a SKILL.md: request (the first bold or quoted text) and acceptance (after "Acceptance:").
export function examplesOf(md) {
  const sec = /^## Examples\s*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(md);
  if (!sec) return [];
  return sec[1].split(/\n(?=\d+\.\s)/).map((item) => item.trim()).filter((i) => /^\d+\./.test(i)).map((item) => {
    const body = item.replace(/^\d+\.\s*/, '');
    const req = /\*\*"?([^*]+?)"?\*\*/.exec(body) || /"([^"]+)"/.exec(body);
    const acc = /Acceptance:\s*([\s\S]*)$/.exec(body);
    return { request: (req ? req[1] : body.split(/[.→]/)[0]).replace(/^["“]|["”]$/g, '').trim(), acceptance: acc ? acc[1].trim().replace(/\s+/g, ' ') : '' };
  });
}

// The near misses a description names after "Not for".
export function nearMissesOf(description) {
  const m = /Not for\s+([\s\S]*)$/i.exec(description || '');
  if (!m) return [];
  return m[1].replace(/\.$/, '').split(/,\s*(?:or\s+)?|;\s*|\s+or\s+/).map((s) => s.trim()).filter((s) => s.length > 3);
}

const grader = (fields, body = '') => `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${typeof v === 'string' ? JSON.stringify(v) : v}`).join('\n')}\n---\n${body ? `${body}\n` : ''}`;

export function initCases(root, name, { force = false } = {}) {
  const file = path.join(skillDir(root, name), 'SKILL.md');
  if (!fs.existsSync(file)) throw new Error(`No SKILL.md for ${name} in .claude/skills/ or skills/`);
  name = skillName(name);
  const md = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const fm = frontmatter(md) || {};
  const dir = casesDir(root, name);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length && !force) throw new Error(`${path.relative(root, dir)} already has cases; edit them, or pass --force to add the missing ones`);
  const made = [];
  const write = (id, prompt, graders, tags) => {
    const d = path.join(dir, id);
    if (fs.existsSync(d)) return;
    fs.mkdirSync(path.join(d, 'graders'), { recursive: true });
    fs.writeFileSync(path.join(d, 'prompt.md'), `---\ntags: [${tags.join(', ')}]\nmax_turns: 20\n---\n${prompt}\n`);
    for (const [g, content] of Object.entries(graders)) fs.writeFileSync(path.join(d, 'graders', `${g}.md`), content);
    made.push(id);
  };
  examplesOf(md).forEach((ex, i) => write(`example-${i + 1}`, ex.request, {
    triggers: grader({ type: 'skill_triggered', expect: true }),
    ...(ex.acceptance ? { acceptance: grader({ type: 'llm' }, ex.acceptance) } : {}),
  }, ['trigger', 'behavior']));
  nearMissesOf(fm.description).forEach((nm, i) => write(`near-miss-${i + 1}`, `${PLACEHOLDER} a request a person would type that is about "${nm}", so it should not load ${name} -->`, {
    quiet: grader({ type: 'skill_triggered', expect: false }),
  }, ['near-miss']));
  write('held-out-1', `${PLACEHOLDER} one real request this skill must handle, written without reading SKILL.md, and its checks in graders/ -->`, {
    triggers: grader({ type: 'skill_triggered', expect: true }),
  }, ['held-out']);
  return { dir, made };
}

function readCase(dir) {
  const text = fs.readFileSync(path.join(dir, 'prompt.md'), 'utf8').replace(/\r\n/g, '\n');
  const fm = frontmatter(text) || {};
  const prompt = text.replace(/^---\n[\s\S]*?\n---\n/, '').trim();
  const tags = (fm.tags || '').replace(/[[\]]/g, '').split(',').map((s) => s.trim()).filter(Boolean);
  const gdir = path.join(dir, 'graders');
  const graders = fs.existsSync(gdir) ? fs.readdirSync(gdir).filter((f) => f.endsWith('.md')).sort().map((f) => {
    const g = fs.readFileSync(path.join(gdir, f), 'utf8').replace(/\r\n/g, '\n');
    return { name: path.basename(f, '.md'), ...(frontmatter(g) || {}), body: g.replace(/^---\n[\s\S]*?\n---\n/, '').trim() };
  }) : [];
  return { id: path.basename(dir), prompt, tags, maxTurns: Number(fm.max_turns || 20), runs: fm.runs ? Number(fm.runs) : null, allowedTools: (fm.allowed_tools || '').replace(/[[\]]/g, '').split(',').map((s) => s.trim()).filter(Boolean), graders };
}

export function loadCases(root, name) {
  const dir = casesDir(root, name);
  if (!fs.existsSync(dir)) throw new Error(`No cases for ${name}; run init first.`);
  return fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, 'prompt.md'))).sort().map((d) => readCase(path.join(dir, d)));
}

// The run as recorded by `claude -p --output-format stream-json --verbose`.
export function parseTrace(text) {
  const events = String(text).split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const tools = [];
  for (const e of events) if (e.type === 'assistant') for (const b of e.message?.content || []) if (b.type === 'tool_use') tools.push({ name: b.name, input: b.input || {} });
  const result = events.filter((e) => e.type === 'result').pop() || {};
  const u = result.usage || {};
  return { tools, last: result.result || '', cost: result.total_cost_usd ?? null, turns: result.num_turns ?? null, tokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0), error: result.is_error ? result.subtype || 'error' : null };
}

export function triggered(trace, name) {
  return trace.tools.some((t) => (t.name === 'Skill' && [t.input.skill, t.input.command, t.input.name].some((v) => v && (v === name || String(v).endsWith(`:${name}`))))
    || (t.name === 'Read' && String(t.input.file_path || '').replace(/\\/g, '/').endsWith(`/skills/${name}/SKILL.md`)));
}

function walk(dir, base = dir) {
  const out = [];
  for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, base)); else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}

export async function gradeRun(kase, trace, ws, name, { judge } = {}) {
  const results = [];
  for (const g of kase.graders) {
    let ok = null; let note = '';
    if (g.type === 'skill_triggered') ok = triggered(trace, name) === (String(g.expect) !== 'false');
    else if (g.type === 'regex') {
      const text = g.target === 'trace' ? JSON.stringify(trace.tools) : trace.last;
      const hit = new RegExp(g.pattern, g.flags || '').test(text);
      ok = g.match === 'not_contains' ? !hit : hit;
    } else if (g.type === 'tool_used') {
      const n = trace.tools.filter((t) => t.name === g.tool).length;
      ok = n >= Number(g.min ?? 1) && (g.max === undefined || n <= Number(g.max));
    } else if (g.type === 'file_exists') {
      const found = walk(ws).some((f) => matches(g.path, f));
      ok = found === (String(g.exists) !== 'false');
    } else if (g.type === 'shell') {
      ok = spawnSync(g.run, { cwd: ws, shell: true, encoding: 'utf8', timeout: 120000 }).status === 0;
    } else if (g.type === 'llm') {
      if (!judge) { note = 'skipped: no --judge-model'; }
      else {
        judge.start({ system: 'You grade one run of an AI assistant against criteria. Answer with PASS or FAIL on the first line, then one sentence why. Answer UNKNOWN when the run does not show enough to tell.', tools: [] });
        judge.user(`Criteria:\n${g.body}\n\nRequest:\n${kase.prompt}\n\nTools the assistant used: ${trace.tools.map((t) => t.name).join(', ') || 'none'}\n\nFinal answer:\n${trace.last}`);
        const r = await judge.step();
        const first = r.text.trim().split('\n')[0].toUpperCase();
        ok = first.startsWith('PASS') ? true : first.startsWith('FAIL') ? false : null;
        note = r.text.trim().slice(0, 300);
      }
    } else note = `unknown grader type ${g.type}`;
    results.push({ grader: g.name, type: g.type, ok, note });
  }
  const scored = results.filter((r) => r.ok !== null);
  return { results, score: scored.length ? mean(scored.map((r) => (r.ok ? 1 : 0))) : null, passed: scored.length > 0 && scored.every((r) => r.ok) };
}

const git = (cwd, ...args) => runGit(args, cwd);

// A worktree at HEAD with the skill as the arm needs it: the working tree's version, an older ref's, or none.
// A library's usage skill is placed under .claude/skills too, so the run loads it the way a consumer project would.
function workspace(root, name, arm, out) {
  const ws = path.join(out, 'ws', `${arm.label}-${Math.random().toString(36).slice(2, 8)}`);
  git(root, 'worktree', 'add', '--detach', '--quiet', ws, 'HEAD');
  const src = skillDir(root, name);
  const rel = path.relative(root, src).split(path.sep).join('/');
  const target = path.join(ws, '.claude', 'skills', skillName(name));
  fs.rmSync(path.join(ws, rel), { recursive: true, force: true });
  fs.rmSync(target, { recursive: true, force: true });
  if (arm.kind === 'working') fs.cpSync(src, target, { recursive: true });
  else if (arm.kind === 'ref') {
    const files = git(root, 'ls-tree', '-r', '--name-only', arm.ref, '--', rel).split('\n').filter(Boolean);
    if (!files.length) throw new Error(`${arm.ref} has no ${rel}`);
    for (const f of files) { const p = path.join(target, path.relative(rel, f)); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, execFileSync('git', ['show', `${arm.ref}:${f}`], { cwd: root })); }
  }
  // Cases and their answers stay out of the workspace, so the run cannot read its own graders.
  fs.rmSync(path.join(ws, 'evals', 'skills'), { recursive: true, force: true });
  return ws;
}

async function cmdRun(root, name, flags) {
  if (!flags.model) throw Object.assign(new Error('--model <exact model id> is required'), { usage: true });
  if (!fs.existsSync(path.join(skillDir(root, name), 'SKILL.md'))) throw new Error(`No SKILL.md for ${name} in .claude/skills/ or skills/`);
  name = skillName(name);
  const only = list(flags.cases);
  const cases = loadCases(root, name).filter((c) => !only.length || only.includes(c.id));
  const unwritten = cases.filter((c) => c.prompt.includes(PLACEHOLDER));
  if (unwritten.length) throw new Error(`Write these cases first: ${unwritten.map((c) => c.id).join(', ')}`);
  const baseline = flags.baseline === undefined ? null : String(flags.baseline);
  const arms = [{ label: 'candidate', kind: 'working' }, ...(baseline ? [baseline === 'none' ? { label: 'baseline', kind: 'none' } : { label: 'baseline', kind: 'ref', ref: baseline }] : [])];
  const claude = process.env.ZF_CLAUDE_BIN || 'claude';
  const judge = flags['judge-model'] ? anthropic({ model: flags['judge-model'], maxTokens: 1000 }) : null;
  const dir = evalsRoot(root, `skill-${name}`);
  const info = gitInfo(root, [`.claude/skills/${name}`]);
  if (movingAlias(flags.model)) console.error(`warning: ${flags.model} moves to newer models; pin the exact version.`);
  const setup = runSetup(loadConfig(root).config, { on: list(flags['plugins-on']), coreRules: flags['core-rules'] === 'off' ? false : flags['core-rules'] === 'on' ? true : undefined });
  console.error(`plugins off in every arm: ${setup.off.join(', ') || 'none'}; base rules ${setup.coreRules ? 'on' : 'off'}`);
  const outs = {};
  for (const arm of arms) {
    const out = newRound(dir, `${flags.label ? `${flags.label}-` : ''}${arm.label}`);
    outs[arm.label] = out;
    const results = { pluginsOff: setup.off, coreRules: setup.coreRules, skill: name, arm: arm.label, source: arm.kind === 'ref' ? arm.ref : arm.kind, model: flags.model, date: new Date().toISOString(), ...info, runs: [] };
    for (const kase of cases) {
      const n = Number(flags.runs || kase.runs || 3);
      for (let i = 1; i <= n; i++) {
        const ws = workspace(root, name, arm, out);
        const args = ['-p', kase.prompt, '--model', flags.model, '--output-format', 'stream-json', '--verbose', '--setting-sources', 'project', '--settings', setup.settings, '--max-turns', String(kase.maxTurns), '--permission-mode', 'acceptEdits'];
        if (kase.allowedTools.length) args.push('--allowed-tools', kase.allowedTools.join(','));
        if (flags['max-budget-usd']) args.push('--max-budget-usd', String(flags['max-budget-usd']));
        // cmd.exe (which runs npm's claude.cmd on Windows) cuts an argument at a line break: such a prompt goes on stdin.
        const onStdin = process.platform === 'win32' && /[\r\n]/.test(kase.prompt);
        const r = spawnCmd(claude, onStdin ? args.filter((_, j) => j !== 1) : args, { cwd: ws, encoding: 'utf8', timeout: 900000, ...(onStdin ? { input: kase.prompt } : {}), env: { ...process.env, ...setup.env } });
        const traceFile = path.join(out, 'runs', `${kase.id}-${i}.jsonl`);
        fs.mkdirSync(path.dirname(traceFile), { recursive: true });
        fs.writeFileSync(traceFile, r.stdout || '');
        const trace = parseTrace(r.stdout);
        const g = await gradeRun(kase, trace, ws, name, { judge });
        results.runs.push({ case: kase.id, run: i, passed: g.passed, score: g.score, triggered: triggered(trace, name), tokens: trace.tokens, cost: trace.cost, turns: trace.turns, tags: kase.tags, heldOut: kase.tags.includes('held-out'), graders: g.results, ...(r.status !== 0 ? { error: `claude exited ${r.status}: ${String(r.stderr).trim().slice(-300)}` } : {}) });
        console.log(`${arm.label} ${kase.id} #${i}: ${g.passed ? 'pass' : 'fail'} (${g.results.map((x) => `${x.grader} ${x.ok === null ? 'skipped' : x.ok ? 'ok' : 'no'}`).join(', ')})`);
        if (!flags.keep) { try { git(root, 'worktree', 'remove', '--force', ws); } catch { fs.rmSync(ws, { recursive: true, force: true }); } }
      }
    }
    const rate = (tag, want) => { const rs = results.runs.filter((r) => r.tags.includes(tag)); return rs.length ? rs.filter((r) => r.triggered === want).length / rs.length : null; };
    results.triggerRate = rate('trigger', true);
    results.nearMissQuietRate = rate('near-miss', false);
    results.cost = results.runs.reduce((s, r) => s + (r.cost || 0), 0);
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
    console.log(`${arm.label}: triggers ${pct(results.triggerRate)} of trigger cases, stays quiet on ${pct(results.nearMissQuietRate)} of near misses, $${results.cost.toFixed(2)} → ${out}`);
  }
  if (outs.baseline) console.log(`compare: skill-evals.mjs compare ${path.basename(outs.baseline)} ${path.basename(outs.candidate)} --skill ${name}`);
  try { git(root, 'worktree', 'prune'); } catch {}
}

const pct = (v) => (v === null || v === undefined ? '-' : `${Math.round(v * 100)}%`);

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'force', 'keep']);
  const [cmd, a, b] = _;
  const root = findProjectRoot(flags.root || process.cwd());
  const usage = 'Usage: skill-evals.mjs init <name> | run <name> --model <id> [--runs 3] [--baseline none|<ref>] | compare <base> <cand> --skill <name> | rounds <name>';
  try {
    if (cmd === 'init') {
      if (!a) throw Object.assign(new Error(usage), { usage: true });
      const r = initCases(root, a, { force: !!flags.force });
      console.log(`${r.made.length} case(s) in ${path.relative(root, r.dir) || r.dir}: ${r.made.join(', ') || 'none new'}`);
      const todo = loadCases(root, a).filter((c) => c.prompt.includes(PLACEHOLDER)).map((c) => c.id);
      if (todo.length) console.log(`Write the request in: ${todo.join(', ')}`);
    } else if (cmd === 'run') { if (!a) throw Object.assign(new Error(usage), { usage: true }); await cmdRun(root, a, flags); }
    else if (cmd === 'compare') {
      if (!a || !b || !flags.skill) throw Object.assign(new Error(usage), { usage: true });
      const dir = evalsRoot(root, `skill-${flags.skill}`);
      const base = readResults(findRound(dir, a)); const cand = readResults(findRound(dir, b));
      const cmp = compareRounds(base, cand, { margin: Number(flags.margin ?? 0.05) });
      cmp.trigger = { baseline: base.triggerRate, candidate: cand.triggerRate };
      cmp.nearMissQuiet = { baseline: base.nearMissQuietRate, candidate: cand.nearMissQuietRate };
      if (flags.json) console.log(JSON.stringify(cmp, null, 2));
      else console.log(`${formatComparison(cmp)}\n\nTriggers: ${pct(base.triggerRate)} → ${pct(cand.triggerRate)}; quiet on near misses: ${pct(base.nearMissQuietRate)} → ${pct(cand.nearMissQuietRate)}.`);
    } else if (cmd === 'rounds') {
      const dir = evalsRoot(root, `skill-${a}`);
      for (const r of fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => d !== 'LATEST').sort() : []) {
        const f = path.join(dir, r, 'results.json');
        const res = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
        console.log(`${r}  ${res ? `${res.arm} (${res.source}) · ${res.model} · ${res.commit}${res.dirty ? ' (dirty)' : ''} · ${res.runs.length} runs` : 'unfinished'}`);
      }
    } else { console.error(usage); process.exit(2); }
  } catch (e) { console.error(e.usage ? e.message : `error: ${e.message}`); process.exit(e.usage ? 2 : 1); }
}
