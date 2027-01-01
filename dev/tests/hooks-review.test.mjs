// Hooks after the review of 2026-12-27: read-only agents, the delivery worktree, subagents that wrote nothing, the
// gate before a workflow report, background workflows, session start that never loses the base rules, state files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { repo, write, run, git, PLUGIN, tmp, DATA } from './helpers.mjs';

const CHECK = "const fs=require('fs'); const bad=process.argv.slice(2).filter(f=>fs.existsSync(f)&&fs.readFileSync(f,'utf8').includes('TYPEERR')); if(bad.length){console.error('type error in '+bad.join(','));process.exit(1)}";
function project(extra = {}) {
  const root = repo({ commands: { lintFile: {}, formatFile: {}, affectedChecks: ['node tools/check.cjs {files}'] }, maxGateAttempts: 2, ...extra });
  write(root, 'tools/check.cjs', CHECK);
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'tools');
  return root;
}
const guard = (input) => { const r = run('hooks/write-guard.mjs', { input }); return r.json?.hookSpecificOutput?.permissionDecision || 'allow'; };
const sid = (p) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

// ---- write guard: read-only agents ----
test('the reviewer cannot write through formatters, generators, output files, redirects or writing scripts', () => {
  const root = repo();
  const rv = { cwd: root, agent_type: 'zero-friction:reviewer', tool_name: 'Bash' };
  const denied = [
    `node -e "require('fs').writeFileSync('x','y')"`,
    `python3 -c "open('x','w').write('y')"`,
    'npx prettier --write src',
    'npx eslint --fix src',
    'pnpm exec nx g @nx/js:lib foo',
    'npx nx generate @nx/angular:component x',
    'tsc -p . 2>out.txt',
    'npm test &> log.txt',
    'curl -o x https://example.com/f',
    'wget -O x https://example.com/f',
    'npm run build',
    'pnpm run release',
    'pnpm exec nx run lib:build',
    'pnpm nx run-many -t lint,build',
    'npx jest --updateSnapshot',
    `node "${PLUGIN}/scripts/delivery/init-delivery.mjs" X "t"`,
    `node "${PLUGIN}/scripts/config/config.mjs" set languages.specs pt`,
    `node "${PLUGIN}/scripts/delivery/ready.mjs" reviewed X`,
    `node "${PLUGIN}/scripts/delivery/ready.mjs" blocked X evidence --why "no browser"`,
  ];
  for (const command of denied) assert.equal(guard({ ...rv, tool_input: { command } }), 'deny', command);
  const allowed = [
    'git diff main...HEAD', 'git log --oneline -5', 'git show HEAD:a.ts', 'git diff -u a b',
    'cat a.ts 2>/dev/null', 'npm test 2>&1 | tail -5', 'dir 2> nul',
    'npm test', 'pnpm run lint', 'pnpm exec nx run lib:test', 'pnpm nx run-many -t lint,test', 'npx vitest run src/a.spec.ts',
    `node "${PLUGIN}/scripts/config/config.mjs" for src/a.ts`,
    `node "${PLUGIN}/scripts/reuse/reuse-scan.mjs" --root ${root}`,
    `node "${PLUGIN}/scripts/reuse/list-generators.mjs"`,
    `node "${PLUGIN}/scripts/checks/reinvented.mjs" --json`,
    `node "${PLUGIN}/scripts/delivery/records.mjs" --base main`,
    `node "${PLUGIN}/scripts/checks/new-units.mjs"`,
    'node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/ready.mjs" X',
  ];
  for (const command of allowed) assert.equal(guard({ ...rv, tool_input: { command } }), 'allow', command);
  assert.equal(guard({ cwd: root, agent_type: 'zero-friction:researcher', tool_name: 'Bash', tool_input: { command: 'npx prettier --write .' } }), 'deny');
  // Other agents keep running their project's commands.
  assert.equal(guard({ cwd: root, tool_name: 'Bash', tool_input: { command: 'npx prettier --write src' } }), 'allow');
});

test('read-only agents run scripts behind workspace flags and test-like names, and search for command words', async () => {
  const { readOnlyWrite } = await import('../../hooks/write-guard.mjs');
  for (const c of ['pnpm --filter web test', 'pnpm -F web lint', 'pnpm --dir libs/x test', 'pnpm -C libs/x typecheck', 'yarn workspace a test', 'yarn workspace a run lint', 'npm -w pkg test', 'npm --workspace=pkg test',
    'npm run format:check', 'pnpm run fmt:check', 'pnpm run e2e', 'pnpm nx run app:e2e', 'rg "nx g " docs', 'grep -rn "rm -rf" scripts', 'rg npm docs', 'npx tsc --noEmit -p .', 'npx playwright test', 'npm exec -- vitest run', 'git --no-pager log -5']) {
    assert.equal(readOnlyWrite(c), null, c);
  }
  for (const c of ['pnpm --filter web build', 'yarn workspace a build', 'npm -w pkg run deploy', 'pnpm run format', 'bash -c "rm -rf x"', 'sh -c "git commit -m x"']) assert.ok(readOnlyWrite(c), c);
});

test('read-only agents cannot write through git global options, find, perl, node -e, flags before a subcommand or a relative plugin script', async () => {
  const { readOnlyWrite } = await import('../../hooks/write-guard.mjs');
  const denied = [
    'git -C . commit -m x', 'git --no-pager push', 'git -c user.name=x commit -m y', 'find . -delete', 'find . -name "*.tmp" -exec rm {} +', 'find . -execdir /bin/rm {} ;', 'perl -pi -e s/a/b/ f', 'sed -Ei s/a/b/ f',
    ...['rmSync', 'unlinkSync', 'mkdirSync', 'rmdirSync', 'renameSync', 'copyFileSync', 'appendFileSync'].map((f) => `node -e "require('fs').${f}('x')"`),
    `node "${PLUGIN}/scripts/config/config.mjs" --user set languages.specs pt`,
    `node "${PLUGIN}/scripts/delivery/ready.mjs" --dir /x reviewed D1`,
    `cd "${PLUGIN}" && node scripts/delivery/push.mjs`,
    'npx cowsay hi', 'pnpm dlx create-thing', 'npm exec some-pkg', 'yarn dlx foo', 'npm exec -c "rm -rf x"', 'npx tsc -p .', 'npx playwright install',
  ];
  for (const c of denied) assert.ok(readOnlyWrite(c), c);
  for (const c of [`cd "${PLUGIN}" && node scripts/delivery/status.mjs --json`, 'find . -name "*.ts" -exec grep -l x {} +', `node -e "console.log(require('fs').readFileSync('a','utf8'))"`, `node "${PLUGIN}/scripts/config/config.mjs" --user get languages.specs`]) assert.equal(readOnlyWrite(c), null, c);
});

test('readOnlyWrite names why a command writes', async () => {
  const { readOnlyWrite, READ_ONLY_SCRIPTS } = await import('../../hooks/write-guard.mjs');
  assert.match(readOnlyWrite('npx prettier --write .'), /--write/);
  assert.match(readOnlyWrite('cmd 2>out.txt'), /stream/);
  assert.equal(readOnlyWrite('cmd 2>&1'), null);
  assert.ok(READ_ONLY_SCRIPTS.includes('reuse-scan') && READ_ONLY_SCRIPTS.includes('records'));
});

// ---- write guard: the delivery worktree ----
test('a session in a plugin worktree may write into the delivery/<id> worktree whose plan is in its own checkout', () => {
  const root = repo();
  const mine = path.join(root, '.claude', 'worktrees', 'issue');
  git(root, 'worktree', 'add', '-q', '-b', 'issue', mine);
  write(mine, '.zero-friction/deliveries/D-7/plan.md', '# D-7 x\n');
  write(root, '.zero-friction/deliveries/D-9/plan.md', '# D-9 x\n');
  const outside = path.join(tmp('zf-wtdir-'), 'delivery-D-7');
  git(root, 'worktree', 'add', '-q', '-b', 'delivery/D-7', outside);
  const other = path.join(tmp('zf-wtdir-'), 'delivery-D-8');
  git(root, 'worktree', 'add', '-q', '-b', 'delivery/D-8', other);
  const nine = path.join(tmp('zf-wtdir-'), 'delivery-D-9');
  git(root, 'worktree', 'add', '-q', '-b', 'delivery/D-9', nine);
  assert.equal(guard({ cwd: mine, tool_name: 'Edit', tool_input: { file_path: path.join(outside, 'src/a.ts') } }), 'allow', 'D-7 has its plan here');
  assert.equal(guard({ cwd: mine, tool_name: 'Edit', tool_input: { file_path: path.join(other, 'src/a.ts') } }), 'deny', 'D-8 has no plan');
  assert.equal(guard({ cwd: mine, tool_name: 'Edit', tool_input: { file_path: path.join(nine, 'src/a.ts') } }), 'deny', 'D-9\'s plan is in another checkout');
  assert.equal(guard({ cwd: mine, tool_name: 'Edit', tool_input: { file_path: path.join(root, 'src/a.ts') } }), 'deny', 'the main checkout stays out');
  // A block implementer in its own worktree never writes into the delivery worktree, even with the plan beside it.
  const blk = path.join(root, '.claude', 'worktrees', 'blk');
  git(root, 'worktree', 'add', '-q', '-b', 'blk', blk);
  write(blk, '.zero-friction/deliveries/D-7/plan.md', '# D-7 x\n');
  assert.equal(guard({ cwd: blk, agent_type: 'zero-friction:implementer', agent_id: 'i1', tool_name: 'Edit', tool_input: { file_path: path.join(outside, 'src/a.ts') } }), 'deny');
  assert.equal(guard({ cwd: blk, tool_name: 'Edit', tool_input: { file_path: path.join(outside, 'src/a.ts') } }), 'allow', 'the same checkout, as the session that runs it');
});

test('isScratch and pathKey ignore letter case on Windows and macOS', async () => {
  const { isScratch } = await import('../../hooks/write-guard.mjs');
  const { pathKey } = await import('../../scripts/lib/hookio.mjs');
  assert.equal(pathKey('/A/B', 'darwin'), pathKey('/a/b', 'darwin'));
  assert.notEqual(pathKey('/A/B', 'linux'), pathKey('/a/b', 'linux'));
  assert.equal(isScratch('/Dev/Repo/src/a.ts', ['/dev/repo'], [], 'darwin'), false, 'inside the checkout, whatever the case');
  assert.equal(isScratch('/Dev/Repo/tmp/a.mjs', ['/dev/repo'], [], 'darwin'), true);
  assert.equal(isScratch('/Dev/Repo/src/a.ts', ['/dev/repo'], [], 'linux'), true, 'a case-sensitive disk keeps them apart');
});

// ---- exit gate ----
test('a subagent that wrote nothing is not held to the rest of the checkout', () => {
  const root = project();
  write(root, 'src/bad.js', 'TYPEERR\n');
  const session_id = sid('reader');
  const r = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id, agent_id: 'r1', agent_type: 'general-purpose', hook_event_name: 'SubagentStop' } });
  assert.equal(r.stdout, '', r.stdout);
  // An implementer in its own linked worktree still answers for that worktree's changes, made by shell or not.
  const wt = path.join(root, '.claude', 'worktrees', 'blk');
  git(root, 'worktree', 'add', '-q', '-b', 'blk', wt);
  write(wt, 'src/bad.js', 'TYPEERR\n');
  const impl = run('hooks/exit-gate.mjs', { input: { cwd: wt, session_id, agent_id: 'i1', agent_type: 'zero-friction:implementer', hook_event_name: 'SubagentStop' } });
  assert.equal(impl.json?.decision, 'block');
  assert.match(impl.json.reason, /type error in src\/bad\.js/);
});

test('before an implementer\'s workflow report the gate denies the StructuredOutput call, and its stop does not run the checks again', () => {
  const root = project();
  const wt = path.join(root, '.claude', 'worktrees', 'blk');
  git(root, 'worktree', 'add', '-q', '-b', 'blk', wt);
  write(wt, 'src/bad.js', 'TYPEERR\n');
  const session_id = sid('so');
  const pre = { cwd: wt, session_id, agent_id: 'i1', agent_type: 'zero-friction:implementer', hook_event_name: 'PreToolUse', tool_name: 'StructuredOutput', tool_input: { status: 'done' } };
  const r = run('hooks/exit-gate.mjs', { input: pre });
  assert.equal(r.json?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /attempt 1 of 2[\s\S]*type error/);
  // Another agent's StructuredOutput, or another tool, is left alone.
  assert.equal(run('hooks/exit-gate.mjs', { input: { ...pre, agent_type: 'general-purpose' } }).stdout, '');
  assert.equal(run('hooks/exit-gate.mjs', { input: { ...pre, tool_name: 'Bash' } }).stdout, '');
  // Fixed and committed: the report goes, and the stop that follows passes at once.
  write(wt, 'src/bad.js', 'fine\n');
  git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'block');
  assert.equal(run('hooks/exit-gate.mjs', { input: pre }).stdout, '');
  write(wt, 'tools/check.cjs', 'process.exit(1)');
  // The tree changed (the check itself), so the stop runs the checks again.
  assert.equal(run('hooks/exit-gate.mjs', { input: { ...pre, hook_event_name: 'SubagentStop', tool_name: undefined } }).json?.decision, 'block');
});

test('the main session stopping while run-delivery runs gets a note, not a block', () => {
  const root = project();
  write(root, 'src/bad.js', 'TYPEERR\n');
  const input = { cwd: root, session_id: sid('bg'), hook_event_name: 'Stop', background_tasks: [{ id: 't1', type: 'workflow', status: 'running', description: 'run delivery', name: 'run-delivery' }] };
  const r = run('hooks/exit-gate.mjs', { input });
  assert.equal(r.json?.decision, undefined);
  assert.match(r.json?.systemMessage || '', /run-delivery workflow is still running/);
  assert.equal(run('hooks/exit-gate.mjs', { input }).stdout, '', 'the note shows once');
  const done = run('hooks/exit-gate.mjs', { input: { ...input, background_tasks: [{ ...input.background_tasks[0], status: 'completed' }] } });
  assert.equal(done.json?.decision, 'block', 'a finished workflow does not hold the checks back');
});

test('a Markdown-only change still hears that the open delivery is not ready', async () => {
  process.env.CLAUDE_PLUGIN_DATA = DATA;
  const { recordWrite } = await import('../../scripts/lib/session-work.mjs');
  const root = project();
  write(root, '.zero-friction/deliveries/X/plan.md', '# X t\n\n- [ ] open item\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'plan');
  const spec = write(root, 'docs/specs/a/b/spec.md', '# spec\n');
  const session = sid('md');
  recordWrite(session, null, [spec]);
  const r = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: session, hook_event_name: 'Stop' } });
  assert.match(r.json?.reason || '', /Delivery X is not ready yet/);
});

// ---- session start ----
test('session start keeps the base rules when a part of the state throws', () => {
  const root = repo({});
  fs.mkdirSync(path.join(root, '.zero-friction/deliveries/BROKEN/plan.md'), { recursive: true });
  const r = run('hooks/session-start.mjs', { input: { cwd: root, hook_event_name: 'SessionStart' } });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.json.hookSpecificOutput.additionalContext, /zero-friction base rules/);
  assert.match(r.stderr, /session start skipped open deliveries/);
});

test('a sweep past its deadline stops between worktrees, and the upkeep says what it left', async () => {
  const { sweepWorktrees, finishedWorktrees } = await import('../../scripts/lib/worktrees.mjs');
  const { worktreeUpkeep } = await import('../../hooks/session-start.mjs');
  const root = repo({});
  const idle = run('worktree/wt.mjs', { args: ['create', 'idle'], cwd: root }).stdout.trim();
  assert.ok(fs.existsSync(idle), idle);
  const later = Date.now() + 48 * 3600e3;
  assert.deepEqual(sweepWorktrees(root, later, 6, {}, { deadline: Date.now() - 1 }), [], 'past the deadline: nothing is looked at');
  assert.ok(fs.existsSync(idle));
  assert.deepEqual(finishedWorktrees(root, {}, { deadline: Date.now() - 1 }), []);
  let clock = 0;
  const res = worktreeUpkeep(root, 'deadline-test', { budgetMs: 50, steps: [
    ['swept', 'sweep', () => { const t = Date.now(); while (Date.now() - t < 80) clock++; return ['x']; }],
    ['adopted', 'adopt', () => ['never']],
  ] });
  assert.deepEqual(res.swept, ['x']);
  assert.deepEqual(res.adopted, [], 'a step after the deadline does not run');
  assert.deepEqual(res.skipped, ['sweep (the rest of the worktrees)', 'adopt']);
});

test('session start fits under the limit after the notes, cutting state lines and never the base rules', async () => {
  const { fit, readCore, LIMIT } = await import('../../hooks/session-start.mjs');
  const core = readCore({});
  const lines = Array.from({ length: 200 }, (_, i) => `- line ${i} ${'x'.repeat(60)}`);
  const keep = '\n- In this Codex session, the plugin folder is /p.';
  const text = fit(core, lines, keep);
  assert.ok(text.length <= LIMIT, String(text.length));
  assert.ok(LIMIT <= 9500);
  assert.ok(text.startsWith(core));
  assert.ok(text.endsWith(keep.trim()));
  assert.match(text, /more line\(s\) left out for length/);
  assert.equal(fit(core, ['- one'], ''), `${core}\n\n## Project state\n\n- one`);
});

test('session start sweeps hook records older than 14 days, and only those', async () => {
  const { sweepState, stateFile, writeState } = await import('../../scripts/lib/hookio.mjs');
  const dir = tmp('zf-state-');
  const prev = process.env.CLAUDE_PLUGIN_DATA;
  process.env.CLAUDE_PLUGIN_DATA = dir;
  try {
    writeState('gate', 'old-session', { n: 1 });
    writeState('gate', 'new-session', { n: 1 });
    fs.writeFileSync(path.join(dir, 'gate-legacy_key.json'), '{}');
    fs.writeFileSync(path.join(dir, 'someone-elses.json'), '{}');
    const past = (Date.now() - 20 * 86400e3) / 1000;
    for (const f of [stateFile('gate', 'old-session'), path.join(dir, 'gate-legacy_key.json'), path.join(dir, 'someone-elses.json')]) fs.utimesSync(f, past, past);
    assert.equal(sweepState(14), 2);
    assert.ok(fs.existsSync(stateFile('gate', 'new-session')));
    assert.ok(fs.existsSync(path.join(dir, 'someone-elses.json')), 'a file the hooks did not write stays');
    // Keys with long Windows paths give short file names.
    const long = stateFile('reinvented-shown', `${'s'.repeat(40)}-${'a'.repeat(40)}-C:\\Dev\\worktrees\\acme-design\\ACME-100\\${'libs\\x\\'.repeat(30)}file.ts`);
    assert.ok(path.basename(long).length < 60, path.basename(long));
  } finally { if (prev === undefined) delete process.env.CLAUDE_PLUGIN_DATA; else process.env.CLAUDE_PLUGIN_DATA = prev; }
});

test('parallel agents of one session record their writes without losing each other\'s', async () => {
  const session = sid('par');
  const script = `import('${path.join(PLUGIN, 'scripts/lib/session-work.mjs').split(path.sep).join('/')}').then(({ recordWrite }) => { for (let i = 0; i < 20; i++) recordWrite(process.argv[1], process.argv[2], ['/r/' + process.argv[2] + '-' + i + '.ts']); })`;
  await Promise.all(Array.from({ length: 6 }, (_, k) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', script, session, `agent${k}`], { env: { ...process.env, CLAUDE_PLUGIN_DATA: DATA }, stdio: 'ignore' });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))));
  })));
  process.env.CLAUDE_PLUGIN_DATA = DATA;
  const { runningAgentWrites } = await import('../../scripts/lib/session-work.mjs');
  const running = runningAgentWrites(session);
  assert.equal(running.length, 6);
  for (const a of running) assert.equal(a.files.size, 20, a.agent);
});

// ---- subagent start, lint, options ----
test('subagents get the base rules without the request flow; Claude Code\'s read-only agents get nothing', () => {
  const r = run('hooks/subagent-start.mjs', { input: { hook_event_name: 'SubagentStart', agent_id: 'a', agent_type: 'zero-friction:implementer' } });
  const ctx = r.json.hookSpecificOutput.additionalContext;
  assert.equal(r.json.hookSpecificOutput.hookEventName, 'SubagentStart');
  assert.match(ctx, /zero-friction base rules/);
  assert.match(ctx, /## Where things live/);
  assert.doesNotMatch(ctx, /## Every request/);
  assert.match(ctx, /You run as a subagent/);
  assert.ok(ctx.length < 10000);
  assert.equal(run('hooks/subagent-start.mjs', { input: { hook_event_name: 'SubagentStart', agent_type: 'Explore' } }).stdout, '');
  assert.equal(run('hooks/subagent-start.mjs', { input: { hook_event_name: 'SubagentStart', agent_type: 'general-purpose' }, env: { ZF_CORE_RULES: 'off' } }).stdout, '');
  const hooks = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks/hooks.json'), 'utf8')).hooks;
  assert.match(hooks.SubagentStart[0].hooks[0].command, /subagent-start\.mjs/);
  assert.ok(hooks.PreToolUse.some((h) => h.matcher === 'StructuredOutput' && /exit-gate\.mjs/.test(h.hooks[0].command)));
});

test('lint-file says when the formatter changed the file, and reports a formatter that fails', () => {
  const fmt = "const fs=require('fs');const f=process.argv[2];const s=fs.readFileSync(f,'utf8');if(s.includes('BROKEN')){console.error('cannot parse '+f);process.exit(2)}fs.writeFileSync(f,s.trim()+'\\n')";
  const root = repo({ commands: { lintFile: {}, formatFile: { '**/*.js': 'node tools/fmt.cjs {file}' }, affectedChecks: [] } });
  write(root, 'tools/fmt.cjs', fmt);
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'fmt');
  write(root, 'src/a.js', 'x   \n\n\n');
  const r = run('hooks/lint-file.mjs', { input: { cwd: root, tool_name: 'Write', tool_input: { file_path: path.join(root, 'src/a.js') } } });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.json.hookSpecificOutput.additionalContext, /src\/a\.js: file reformatted/);
  write(root, 'src/b.js', 'x\n');
  assert.equal(run('hooks/lint-file.mjs', { input: { cwd: root, tool_name: 'Write', tool_input: { file_path: path.join(root, 'src/b.js') } } }).stdout, '', 'nothing to say when the file stays the same');
  write(root, 'src/c.js', 'BROKEN\n');
  const bad = run('hooks/lint-file.mjs', { input: { cwd: root, tool_name: 'Write', tool_input: { file_path: path.join(root, 'src/c.js') } } });
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /\(format\)[\s\S]*cannot parse/);
});

test('plugin options and the cloud PATH line are written to the env file once', async () => {
  const { exportOptions } = await import('../../scripts/lib/plugin-options.mjs');
  const envFile = path.join(tmp('zf-env-'), 'env.sh');
  const env = { CLAUDE_PLUGIN_OPTION_GIT_HOST_TOKEN: 'abc' };
  const data = tmp('zf-pd-');
  const opts = { config: { gitHost: { kind: 'github', connection: 'rest' } }, dataDir: data };
  exportOptions(env, envFile, opts);
  exportOptions(env, envFile, opts);
  assert.equal(fs.readFileSync(envFile, 'utf8'), `export ZF_GIT_HOST_TOKEN='abc'\nexport ZF_OPTIONS_FILE='${path.join(data, 'options.json')}'\n`);
});
