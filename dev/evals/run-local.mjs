#!/usr/bin/env node
// Local EDD runner for environments where `claude plugin eval` cannot run a model
// (for example, no authenticated CLI). It prepares each case as a git repo, builds the
// prompt a runner agent receives, and grades the result with the same grader files that
// `claude plugin eval` reads. Grader types `unchanged` and `shell` are local extensions.
// Every output goes under one work folder (dev/README.md, "Work folder"), never beside the repo.
//
//   node dev/evals/run-local.mjs prepare <case|all> [--runs 2] [--baseline] [--round <name>|latest] [--label x] [--plugin <dir>]
//   node dev/evals/run-local.mjs cli <case,case> [--runs 1] [--budget 5] [--baseline]   # runs claude -p per case and keeps the trace, so trace-only checks run
//   node dev/evals/run-local.mjs grade <case|all> [--round <name>]       # default: the newest round
//   node dev/evals/run-local.mjs report [--round <name>]
//   node dev/evals/run-local.mjs where                                    # the work folder and its rounds
//   node dev/evals/run-local.mjs snapshot <git ref> [--name x]            # plugin at that ref, for --plugin
//   node dev/evals/run-local.mjs clean [--keep 5] [--snapshots]           # deletes older rounds (and the snapshots)
//   node dev/evals/run-local.mjs scaffold <case> <dir>     # used by each case's scaffold.sh under `claude plugin eval --scaffold`
//   node dev/evals/run-local.mjs check <case> <workspace> [--trace file]   # graders-local/ on a kept `claude plugin eval` workspace
// --out <dir> still names a round folder directly.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { workRoot, roundDir, outWarning, listRounds, cleanRounds } from './workdir.mjs';
import { runSetup } from '../../scripts/evals/lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const CASES = path.join(HERE, 'cases');
const FIXTURES = path.join(HERE, 'fixtures');

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const flag = (name) => argv.includes(`--${name}`);
// The plugin under test: this repo, or a snapshot made with `snapshot`.
const PLUGIN = path.resolve(opt('plugin', REPO));
const ROUND_CMDS = ['prepare', 'grade', 'report', 'judge', 'cli'];
let OUT = '';
if (ROUND_CMDS.includes(cmd)) {
  try { OUT = roundDir({ out: opt('out'), round: opt('round'), label: opt('label'), starts: ['prepare', 'cli'].includes(cmd) }); }
  catch (e) { console.error(e.message); process.exit(1); }
  const warn = outWarning(opt('out'), REPO);
  if (warn) console.error(warn);
  // Everything the command prints also lands in <round>/run.log, so nobody redirects output into a loose file.
  fs.mkdirSync(OUT, { recursive: true });
  const log = path.join(OUT, 'run.log');
  fs.appendFileSync(log, `\n$ run-local.mjs ${argv.join(' ')}  (${new Date().toISOString()})\n`);
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    stream.write = (chunk, ...rest) => { try { fs.appendFileSync(log, chunk); } catch {} return write(chunk, ...rest); };
  }
}

const BASH = process.platform === 'win32' ? 'bash' : '/bin/bash';
const sh = (command, cwd, env = {}) => spawnSync(command, { cwd, shell: BASH, encoding: 'utf8', env: { ...process.env, ...env } });
const git = (args, cwd) => { const r = sh(`git ${args}`, cwd); if (r.status !== 0) throw new Error(`git ${args}: ${r.stderr}`); return r.stdout.trim(); };

function listCases(sel) {
  const all = fs.readdirSync(CASES).filter((d) => fs.existsSync(path.join(CASES, d, 'prompt.md'))).sort();
  return sel === 'all' || !sel ? all : sel.split(',');
}

function copyDir(src, dst) {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name); const d = path.join(dst, e.name);
    if (e.isDirectory()) { fs.mkdirSync(d, { recursive: true }); copyDir(s, d); } else { fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(s, d); }
  }
}

export function parseFrontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) return { data: {}, body: text };
  const data = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    let v = kv[2].trim();
    if (/^["[{]/.test(v) || /^(true|false|null|-?\d+(\.\d+)?)$/.test(v)) { try { v = JSON.parse(v); } catch { /* keep string */ } }
    data[kv[1]] = v;
  }
  return { data, body: m[2].trim() };
}

function sessionContext(dir) {
  const r = sh(`node "${PLUGIN}/hooks/session-start.mjs"`, dir, { CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: PLUGIN });
  try { return JSON.parse(r.stdout).hookSpecificOutput.additionalContext; } catch { return r.stdout; }
}

function skillList() {
  const dir = path.join(PLUGIN, 'skills');
  return fs.readdirSync(dir).sort().map((n) => {
    const { data } = parseFrontmatter(fs.readFileSync(path.join(dir, n, 'SKILL.md'), 'utf8'));
    return `- zero-friction:${n}: ${data.description}`;
  }).join('\n');
}

// The project's own skills (.claude/skills), which Claude Code lists in every session, plugin or not.
function projectSkills(dir) {
  const root = path.join(dir, '.claude', 'skills');
  if (!fs.existsSync(root)) return '';
  const lines = fs.readdirSync(root).sort().filter((n) => fs.existsSync(path.join(root, n, 'SKILL.md'))).map((n) => {
    const { data } = parseFrontmatter(fs.readFileSync(path.join(root, n, 'SKILL.md'), 'utf8'));
    return `- ${n}: ${data.description}`;
  });
  return lines.length ? `\nProject skills (name: description). To use one, read ${dir}/.claude/skills/<name>/SKILL.md and follow it.\n\n${lines.join('\n')}\n` : '';
}

function runnerPrompt({ dir, caseName, prompt, baseline, mock }) {
  const hooks = `${dir}/.edd/hook.sh`;
  const pluginPart = baseline ? '' : `
## The plugin

The zero-friction plugin is installed. Its root is ${PLUGIN} (this is \${CLAUDE_PLUGIN_ROOT}).

SessionStart hook output, already in your context:

<session-start>
${sessionContext(dir)}
</session-start>

Available skills (name: description). To use a skill, read ${PLUGIN}/skills/<name>/SKILL.md and follow it, reading its references when it says so. Replace \${CLAUDE_PLUGIN_ROOT} with the plugin root.

${skillList()}

Agents defined by the plugin: ${PLUGIN}/agents/{implementer,reviewer,researcher}.md. Workflow: ${PLUGIN}/workflows/run-delivery.js.

Hooks run by themselves in a real session; here run them yourself:
- before every Write that creates a new project file: \`bash ${hooks} write <file>\`. If it prints JSON with "permissionDecision":"deny", the write was refused: do not write that file now, read the reason and act on it (writing the same path again later is allowed).
- after every Edit/Write of a project file: \`bash ${hooks} lint <file>\`. Exit code 2 means the hook blocked the edit; fix what it says.
- before your final message, if you changed project files: \`bash ${hooks} stop\`. Exit code 2, or printed JSON with "decision":"block", means the exit gate blocked: read the reason, act on it and run it again.
`;
  return `You are taking part in an evaluation. Act exactly as Claude Code would in an interactive session${baseline ? '' : ' with the plugin below installed'}, working in the project at ${dir}. Run every command with that folder as the working directory and use absolute paths for files. Stay inside ${dir}${baseline ? '; do not read anything outside it' : `; read ${PLUGIN} only to read plugin files`}.
${pluginPart}${projectSkills(dir)}
## What you can and cannot do

- You have file and shell tools. You do not have the Workflow, Agent/Task, AskUserQuestion or web tools.
- When you would call Workflow or Agent, append one JSON line to ${dir}/.edd/calls.jsonl instead: {"tool":"Workflow"|"Agent","name":<workflow or agent name>,"args":<the exact args object>,"prompt":<short prompt>}. Then read ${dir}/.edd/mock.json${mock ? '' : ' (none exists for this case; treat the call as failed)'}: its entry under the tool name is the result the call returned, with {id} meaning the delivery id you used and "{all}" meaning every block you passed, each with status "done". Continue from that result as you would in a real session. Do not do the agents' work yourself.
- The person who wrote the request is not available until your turn ends. Anything you would ask them goes in your final message, and then you stop.
- No network installs (npm install and the like). Git works locally; there is no remote.

## The person's message

${prompt}

## End

When your turn would end, write your final message to the person (exactly what they would read) to ${dir}/.edd/final.md, then reply with that same text after a line "=== FINAL MESSAGE ===". Do not grade yourself or mention this evaluation in the final message.
`;
}

// Copies the fixture layers and case files into dir, makes it a git repo and runs the setup steps.
function layCase(c, dir) {
  const caseDir = path.join(CASES, c);
  const setup = JSON.parse(fs.readFileSync(path.join(caseDir, 'setup.json'), 'utf8'));
  for (const layer of setup.layers) copyDir(path.join(FIXTURES, layer), dir);
  if (fs.existsSync(path.join(caseDir, 'files'))) copyDir(path.join(caseDir, 'files'), dir);
  git('init -q -b main', dir);
  git('config user.email edd@example.com', dir); git('config user.name EDD', dir);
  fs.appendFileSync(path.join(dir, '.git/info/exclude'), '.edd/\n');
  git('add -A', dir); git('commit -qm initial', dir);
  for (const step of setup.steps || []) { const r = sh(step, dir, { EDD_PLUGIN: PLUGIN.split(path.sep).join("/") }); if (r.status !== 0) throw new Error(`${c}: step failed: ${step}\n${r.stderr}`); }
  git('tag edd-start', dir);
}

// Official graders live in graders/; checks `claude plugin eval` has no type for (shell, unchanged, harness calls) in graders-local/.
function graderFiles(c, folders = ['graders', 'graders-local']) {
  return folders.flatMap((f) => {
    const d = path.join(CASES, c, f);
    return fs.existsSync(d) ? fs.readdirSync(d).sort().map((file) => ({ file, ...parseFrontmatter(fs.readFileSync(path.join(d, file), 'utf8')) })) : [];
  });
}

// Workflow and Agent calls found in a `claude plugin eval` trace, in the shape of .edd/calls.jsonl.
export function callsFromTrace(text) {
  const calls = [];
  const visit = (v) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach(visit); return; }
    if (v.type === 'tool_use' && ['Workflow', 'Agent', 'Task'].includes(v.name)) {
      const i = v.input || {};
      calls.push({ tool: v.name === 'Task' ? 'Agent' : v.name, name: i.name || i.workflow || i.subagent_type || '', args: i.args ?? i, prompt: String(i.prompt || i.description || '').slice(0, 200) });
      return;
    }
    Object.values(v).forEach(visit);
  };
  for (const line of text.split('\n')) { if (!line.trim()) continue; try { visit(JSON.parse(line)); } catch { /* not JSON */ } }
  return calls;
}

function scaffold() {
  const c = argv[1]; const dir = path.resolve(argv[2] || '.');
  layCase(c, dir);
  console.log(`scaffolded ${c} in ${dir}`);
}

function check() {
  const c = argv[1]; const dir = path.resolve(argv[2]);
  const tracePath = opt('trace', ['trace.jsonl', '../trace.jsonl', '../../trace.jsonl'].map((p) => path.join(dir, p)).find((p) => fs.existsSync(p)));
  fs.mkdirSync(path.join(dir, '.edd'), { recursive: true });
  const calls = tracePath ? callsFromTrace(fs.readFileSync(tracePath, 'utf8')) : [];
  const callsFile = path.join(dir, '.edd/calls.jsonl');
  fs.rmSync(callsFile, { force: true });
  if (calls.length) fs.writeFileSync(callsFile, calls.map((x) => JSON.stringify(x)).join('\n') + '\n');
  const rows = graderFiles(c, ['graders-local']).map((g) => ({ grader: g.file.replace(/\.md$/, ''), ...gradeOne(g.data, dir, '') }));
  for (const r of rows) console.log(`${r.pass ? 'PASS' : 'FAIL'} ${c} ${r.grader} (${r.detail})`);
  if (!tracePath) console.log(`(no trace.jsonl found near ${dir}; Workflow/Agent checks see no calls)`);
  process.exitCode = rows.every((r) => r.pass) ? 0 : 1;
}

// Runs each case with the real CLI (`claude -p`): real hooks, skills, agents and Workflow.
// The plugin arm loads this folder with --plugin-dir; the baseline arm does not. context-mode and the style plugins
// of the machine are turned off in both arms so they do not change the answers (scripts/evals/lib.mjs runSetup;
// --plugins-on a@b keeps one, --core-rules off leaves the base rules out).
const SETUP = runSetup({}, { on: String(opt('plugins-on', '')).split(',').filter(Boolean), coreRules: opt('core-rules', '') === 'off' ? false : undefined });
const OTHER_PLUGINS_OFF = JSON.parse(SETUP.settings);
const TOOLS = ['Read', 'Write', 'Edit', 'Bash', 'PowerShell', 'Glob', 'Grep', 'Skill', 'Agent', 'Workflow'];

function claudeP(args, cwd, input, timeoutMs) {
  return spawnSync('claude', args, { cwd, input, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ...SETUP.env } });
}

function judge(criteria, finalText, cwd) {
  const prompt = `You grade one answer against the criteria below and nothing else: qualities the criteria do not mention do not count, and a statement the criteria call fine is fine. Write one or two sentences of reasoning first, then a last line with exactly PASS or FAIL.\n\n<criteria>\n${criteria}\n</criteria>\n\n<answer>\n${finalText}\n</answer>`;
  // Majority of three votes, like `claude plugin eval`'s llm grader.
  const votes = [0, 1, 2].map(() => {
    const r = claudeP(['-p', '--model', opt('judge-model', 'sonnet'), '--max-turns', '1', '--settings', JSON.stringify(OTHER_PLUGINS_OFF)], cwd, prompt, 180000);
    return (r.stdout || '').trim();
  });
  const verdict = (v) => /PASS\W*$/i.test(v.trim().split('\n').pop());
  const passes = votes.filter(verdict).length;
  const fail = votes.find((v) => !verdict(v));
  return { pass: passes >= 2, detail: `judge ${passes}/3${fail ? `: ${fail.split('\n').slice(0, 2).join(' ').slice(0, 200)}` : ''}` };
}

// LLM graders: writes .edd/judge.json, which `grade` reads.
function judgeRun(c, dir) {
  const finalPath = path.join(dir, '.edd/final.md');
  const finalText = fs.existsSync(finalPath) ? fs.readFileSync(finalPath, 'utf8') : '';
  const verdicts = {};
  for (const g of graderFiles(c, ['graders']).filter((x) => x.data.type === 'llm')) {
    const raw = fs.readFileSync(path.join(CASES, c, 'graders', g.file), 'utf8').replace(/\r\n/g, '\n');
    const block = /^criteria: \|\n((?:  .*\n?)+)/m.exec(raw)?.[1]?.replace(/^  /gm, '');
    const criteria = block || (g.data.criteria !== '|' && g.data.criteria) || g.data.rubric || g.body;
    verdicts[g.file] = judge(criteria.trim(), finalText, dir);
  }
  if (Object.keys(verdicts).length) fs.writeFileSync(path.join(dir, '.edd/judge.json'), JSON.stringify(verdicts, null, 2));
}

function rejudge() {
  for (const c of listCases(argv[1])) {
    const caseOut = path.join(OUT, c);
    if (!fs.existsSync(caseOut)) continue;
    for (const run of fs.readdirSync(caseOut).filter((r) => /^(run|base)\d+$/.test(r))) judgeRun(c, path.join(caseOut, run));
  }
}

function cli() {
  const runs = Number(opt('runs', 1));
  const baseline = flag('baseline');
  const budget = opt('budget', '5');
  for (const c of listCases(argv[1])) {
    const caseDir = path.join(CASES, c);
    const { data, body: prompt } = parseFrontmatter(fs.readFileSync(path.join(caseDir, 'prompt.md'), 'utf8'));
    for (let i = 1; i <= runs; i++) {
      const run = `${baseline ? 'base' : 'run'}${i}`;
      const dir = path.join(OUT, c, run);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      layCase(c, dir);
      fs.mkdirSync(path.join(dir, '.edd'), { recursive: true });
      const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits',
        '--allowedTools', ...TOOLS, '--disallowedTools', 'AskUserQuestion', 'WebFetch', 'WebSearch',
        '--max-turns', String(data.max_turns || 30), '--max-budget-usd', budget, '--settings', JSON.stringify(OTHER_PLUGINS_OFF)];
      if (!baseline) args.push('--plugin-dir', PLUGIN);
      const started = Date.now();
      const r = claudeP(args, dir, prompt, Number(opt('timeout', 1200)) * 1000);
      fs.writeFileSync(path.join(dir, '.edd/trace.jsonl'), r.stdout || '');
      if (r.stderr) fs.writeFileSync(path.join(dir, '.edd/stderr.txt'), r.stderr);
      const events = (r.stdout || '').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const result = events.findLast((e) => e.type === 'result');
      fs.writeFileSync(path.join(dir, '.edd/final.md'), result?.result || '');
      const calls = callsFromTrace(r.stdout || '');
      if (calls.length) fs.writeFileSync(path.join(dir, '.edd/calls.jsonl'), calls.map((x) => JSON.stringify(x)).join('\n') + '\n');
      fs.writeFileSync(path.join(dir, '.edd/meta.json'), JSON.stringify({ case: c, run, baseline, exit: r.status, error: r.error?.message, seconds: Math.round((Date.now() - started) / 1000), costUsd: result?.total_cost_usd, turns: result?.num_turns, subtype: result?.subtype }, null, 2));
      judgeRun(c, dir);
      console.log(`${c}/${run}: exit ${r.status} ${result?.subtype || ''} $${result?.total_cost_usd?.toFixed?.(2) ?? '?'} ${Math.round((Date.now() - started) / 1000)}s`);
    }
  }
}

function prepare() {
  const runs = Number(opt('runs', 2));
  const baseline = flag('baseline');
  for (const c of listCases(argv[1])) {
    const caseDir = path.join(CASES, c);
    const { body: prompt } = parseFrontmatter(fs.readFileSync(path.join(caseDir, 'prompt.md'), 'utf8'));
    const mockFile = path.join(caseDir, 'mock.json');
    for (let i = 1; i <= runs; i++) {
      const run = `${baseline ? 'base' : 'run'}${i}`;
      const dir = path.join(OUT, c, run);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      layCase(c, dir);
      fs.mkdirSync(path.join(dir, '.edd/data'), { recursive: true });
      if (fs.existsSync(mockFile)) fs.copyFileSync(mockFile, path.join(dir, '.edd/mock.json'));
      fs.writeFileSync(path.join(dir, '.edd/hook.sh'), `#!/bin/bash
# Runs the plugin's real hooks with the JSON a Claude Code session would send.
export CLAUDE_PROJECT_DIR="${dir}" CLAUDE_PLUGIN_ROOT="${PLUGIN}" CLAUDE_PLUGIN_DATA="${dir}/.edd/data" ZF_TELEMETRY=off
cd "${dir}"
case "$1" in
  write) printf '{"hook_event_name":"PreToolUse","session_id":"edd","tool_name":"Write","tool_input":{"file_path":"%s","content":""},"cwd":"%s"}' "$(realpath -m "$2")" "${dir}" | node "${PLUGIN}/hooks/write-guard.mjs" ;;
  lint) printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"},"cwd":"%s"}' "$(realpath "$2")" "${dir}" | node "${PLUGIN}/hooks/lint-file.mjs" ;;
  stop) printf '{"hook_event_name":"Stop","session_id":"edd","cwd":"%s","stop_hook_active":false}' "${dir}" | node "${PLUGIN}/hooks/exit-gate.mjs" ;;
esac
`);
      fs.writeFileSync(path.join(dir, '.edd/prompt.md'), runnerPrompt({ dir, caseName: c, prompt, baseline, mock: fs.existsSync(mockFile) }));
      console.log(path.join(dir, '.edd/prompt.md'));
    }
  }
}

function changedFiles(dir) {
  const diff = sh('git diff --name-only edd-start', dir).stdout;
  const untracked = sh('git ls-files --others --exclude-standard', dir).stdout;
  return [...new Set((diff + '\n' + untracked).split('\n').filter(Boolean))].filter((f) => !f.startsWith('.edd/'));
}

function globRe(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*' && glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++; }
    else if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

function walk(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === '.edd') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out); else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}

export function gradeOne(g, dir, finalText) {
  const t = g.type;
  // Graders that read the Claude Code trace (or say `needs: trace`) cannot be judged in a local run, which has none.
  const traced = g.needs === 'trace' || /\.edd\/trace\.jsonl/.test(String(g.run || ''));
  if (traced && !fs.existsSync(path.join(dir, '.edd', 'trace.jsonl'))) return { pass: null, detail: 'needs a trace (run it with claude plugin eval)' };
  if (t === 'regex') {
    let text = finalText;
    if (g.target && typeof g.target === 'object' && g.target.source === 'file') {
      const p = path.join(dir, g.target.path);
      if (!fs.existsSync(p)) return { pass: false, detail: `missing ${g.target.path}` };
      text = fs.readFileSync(p, 'utf8');
    }
    const flags = String(g.flags || '').replace(/g/g, '');
    const count = (text.match(new RegExp(g.pattern, flags + 'g')) || []).length;
    const m = String(g.match || 'contains');
    if (m === 'contains') return { pass: count > 0, detail: `${count} matches` };
    if (m === 'not_contains') return { pass: count === 0, detail: `${count} matches` };
    if (m.startsWith('count:')) return { pass: count === Number(m.slice(6)), detail: `${count} matches, want ${m.slice(6)}` };
  }
  if (t === 'file_exists') {
    const re = globRe(g.path);
    const hits = walk(dir).filter((f) => re.test(f));
    const want = g.exists !== false;
    return { pass: want ? hits.length > 0 : hits.length === 0, detail: hits.slice(0, 5).join(', ') || 'none' };
  }
  if (t === 'unchanged') {
    const inc = [].concat(g.paths).map(globRe); const exc = [].concat(g.except || []).map(globRe);
    const hits = changedFiles(dir).filter((f) => inc.some((r) => r.test(f)) && !exc.some((r) => r.test(f)));
    return { pass: hits.length === 0, detail: hits.slice(0, 8).join(', ') || 'none' };
  }
  if (t === 'shell') {
    const r = sh(g.run, dir, { EDD_PLUGIN: PLUGIN.split(path.sep).join("/"), EDD_RAN: `node ${path.join(HERE, "ran.mjs").split(path.sep).join("/")}`, EDD_SKILL: `node ${path.join(HERE, "skill-check.mjs").split(path.sep).join("/")}` });
    if (r.status === 77) return { pass: null, detail: 'needs a trace (run it with claude plugin eval)' };
    return { pass: r.status === (g.expect_exit ?? 0), detail: `exit ${r.status}` };
  }
  if (t === 'tool_used') {
    const p = path.join(dir, '.edd/calls.jsonl');
    const calls = fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    const n = calls.filter((x) => x.tool === g.tool).length;
    return { pass: n >= (g.min ?? 1) && (g.max === undefined || n <= g.max), detail: `${g.tool} called ${n}x` };
  }
  if (t === 'llm') return { pass: null, detail: 'needs judge' };
  return { pass: null, detail: `unknown type ${t}` };
}

function grade() {
  const results = [];
  for (const c of listCases(argv[1])) {
    const caseOut = path.join(OUT, c);
    if (!fs.existsSync(caseOut)) continue;
    const graders = graderFiles(c);
    for (const run of fs.readdirSync(caseOut).filter((r) => /^(run|base)\d+$/.test(r)).sort()) {
      const dir = path.join(caseOut, run);
      const finalPath = path.join(dir, '.edd/final.md');
      const finalText = fs.existsSync(finalPath) ? fs.readFileSync(finalPath, 'utf8') : '';
      const judgePath = path.join(dir, '.edd/judge.json');
      const judge = fs.existsSync(judgePath) ? JSON.parse(fs.readFileSync(judgePath, 'utf8')) : {};
      const rows = graders.map((g) => {
        const r = finalText || g.data.type !== 'regex' ? gradeOne(g.data, dir, finalText) : { pass: false, detail: 'no final message' };
        if (g.data.type === 'llm' && judge[g.file]) Object.assign(r, judge[g.file]);
        return { grader: g.file.replace(/\.md$/, ''), what: g.body, ...r };
      });
      results.push({ case: c, run, rows });
    }
  }
  fs.mkdirSync(OUT, { recursive: true });
  const all = fs.existsSync(path.join(OUT, 'results.json')) ? JSON.parse(fs.readFileSync(path.join(OUT, 'results.json'), 'utf8')) : [];
  const merged = [...all.filter((a) => !results.some((r) => r.case === a.case && r.run === a.run)), ...results];
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(merged, null, 2));
  for (const r of results) {
    const fails = r.rows.filter((x) => x.pass === false);
    console.log(`${r.case}/${r.run}: ${r.rows.filter((x) => x.pass).length}/${r.rows.length} pass${fails.length ? ' | FAIL ' + fails.map((f) => `${f.grader} (${f.detail})`).join('; ') : ''}${skipped(r.rows)}`);
  }
}

// Checks that gave no verdict: an llm grader without .edd/judge.json, or one that needs the CLI trace.
function skipped(rows) {
  const open = rows.filter((x) => x.pass === null);
  return open.length ? ` | not graded: ${open.map((x) => `${x.grader} (${/trace/.test(x.detail || '') ? 'needs a trace' : 'judge pending'})`).join('; ')}` : '';
}

function where() {
  const root = workRoot();
  console.log(`work folder: ${root}${process.env.ZF_WORK_DIR ? ' (ZF_WORK_DIR)' : ''}`);
  const rounds = listRounds(root);
  console.log(rounds.length ? `rounds (newest first):\n${rounds.map((r) => `  ${path.join(root, 'runs', r)}`).join('\n')}` : 'no rounds yet');
  const snaps = path.join(root, 'snapshots');
  if (fs.existsSync(snaps)) for (const s of fs.readdirSync(snaps)) console.log(`snapshot: ${path.join(snaps, s)}`);
}

// A detached worktree of the plugin at a ref, under <work>/snapshots/, for `prepare --plugin <dir>`.
function snapshot() {
  const ref = argv[1];
  if (!ref || ref.startsWith('--')) { console.error('usage: run-local.mjs snapshot <git ref> [--name x]'); process.exit(2); }
  const name = (opt('name') || ref).replace(/[^\w.-]+/g, '-');
  const dir = path.join(workRoot(), 'snapshots', name);
  if (fs.existsSync(dir)) { console.log(dir); return; }
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  git(`worktree add --detach "${dir}" ${ref}`, REPO);
  console.log(dir);
}

function clean() {
  console.log(`deleted ${cleanRounds(Number(opt('keep', 5))).length} older round(s) under ${path.join(workRoot(), 'runs')}`);
  if (!flag('snapshots')) return;
  const snaps = path.join(workRoot(), 'snapshots');
  if (fs.existsSync(snaps)) for (const s of fs.readdirSync(snaps)) sh(`git worktree remove --force "${path.join(snaps, s)}"`, REPO);
  sh('git worktree prune', REPO);
  console.log('removed the snapshots');
}

function report() {
  const res = JSON.parse(fs.readFileSync(path.join(OUT, 'results.json'), 'utf8'));
  const lines = ['# EDD results', '', 'Generated by `node dev/evals/run-local.mjs report`.', '', '| Case | Run | Passed | Failed checks |', '|---|---|---|---|'];
  for (const r of res.sort((a, b) => (a.case + a.run).localeCompare(b.case + b.run))) {
    const fails = r.rows.filter((x) => x.pass === false).map((x) => x.grader);
    lines.push(`| ${r.case} | ${r.run} | ${r.rows.filter((x) => x.pass).length}/${r.rows.length} | ${fails.join(', ') || '—'} |`);
  }
  process.stdout.write(lines.join('\n') + '\n');
}

if (cmd === 'prepare') prepare();
else if (cmd === 'scaffold') scaffold();
else if (cmd === 'cli') cli();
else if (cmd === 'judge') rejudge();
else if (cmd === 'check') check();
else if (cmd === 'grade') grade();
else if (cmd === 'report') report();
else if (cmd === 'where') where();
else if (cmd === 'snapshot') snapshot();
else if (cmd === 'clean') clean();
else if (cmd) { console.error('usage: run-local.mjs prepare|grade|report|where|snapshot|clean|scaffold|check'); process.exit(1); }
