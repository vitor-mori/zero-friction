import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { repo, write, run, git, PLUGIN, tmp } from './helpers.mjs';

const LINT = "const s=require('fs').readFileSync(process.argv[2],'utf8'); if(s.includes('BAD')){console.error('found BAD in '+process.argv[2]);process.exit(1)}";
const CHECK = "const fs=require('fs'); const bad=process.argv.slice(2).filter(f=>fs.existsSync(f)&&fs.readFileSync(f,'utf8').includes('TYPEERR')); if(bad.length){console.error('type error in '+bad.join(','));process.exit(1)}";
const cfg = (extra = {}) => ({ commands: { lintFile: { '**/*.js': 'node tools/lint.cjs {file}' }, formatFile: {}, affectedChecks: ['node tools/check.cjs {files}'] }, maxGateAttempts: 2, ...extra });
function project(extra) {
  const root = repo(cfg(extra));
  write(root, 'tools/lint.cjs', LINT);
  write(root, 'tools/check.cjs', CHECK);
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'tools');
  return root;
}

// ---- session-start ----
test('session-start injects the base rules only where the project is set up, and one line elsewhere', () => {
  const root = repo();
  const r = run('hooks/session-start.mjs', { input: { cwd: root, hook_event_name: 'SessionStart' } });
  assert.equal(r.code, 0);
  const ctx = r.json.hookSpecificOutput.additionalContext;
  assert.doesNotMatch(ctx, /zero-friction base rules/);
  assert.match(ctx, /installed but not set up in this project/);
  assert.ok(ctx.length < 1000, String(ctx.length));
  const set = run('hooks/session-start.mjs', { input: { cwd: repo({}), hook_event_name: 'SessionStart' } }).json.hookSpecificOutput.additionalContext;
  assert.match(set, /zero-friction base rules/);
});

test('session-start bounds the state reading: a part past the budget is left out and named', async () => {
  const { stateLines } = await import('../../hooks/session-start.mjs');
  const root = repo({});
  const lines = stateLines(root, Date.now(), { started: Date.now() - 10000, budgetMs: 1 });
  assert.match(lines.at(-1), /Session start ran out of time before: wsl, open deliveries/);
});

test('subagent-start gives the rules to this plugin\'s agents, and to general-purpose ones only in a set-up project', () => {
  const ctx = (agent_type, cwd) => run('hooks/subagent-start.mjs', { input: { hook_event_name: 'SubagentStart', agent_type, cwd } }).stdout;
  const bare = repo();
  const set = repo({});
  assert.match(ctx('zero-friction:reviewer', bare), /zero-friction base rules/);
  assert.equal(ctx('general-purpose', bare), '');
  assert.match(ctx('general-purpose', set), /zero-friction base rules/);
  assert.equal(ctx('other-plugin:implementer', set), '', 'another plugin\'s agent');
  assert.equal(ctx('zero-implement', set), '', 'a project\'s own named agent');
});

test('session-start lists open deliveries with stale flag and pending decisions', () => {
  const root = repo({ staleDeliveryDays: 3 });
  write(root, '.zero-friction/deliveries/DLV-7/plan.md', '# DLV-7 Outline border\n\nSpecs: shared/form-field\n\n- [x] a\n- [ ] b\n\n## State\n\nSummary: half done\nPending decisions: none\nNext step: select\n');
  const blk = write(root, '.zero-friction/deliveries/DLV-7/select.md', '# Block: select\n\nStatus: needs-decision\nSummary: s\nPending decisions: 1. radius 4 or 6? (recommend 4)\nNext step: x\nFiles: none\nPublic API changed: no\n');
  const old = Date.now() / 1000 - 10 * 86400;
  fs.utimesSync(blk, old, old); fs.utimesSync(path.join(root, '.zero-friction/deliveries/DLV-7/plan.md'), old, old);
  const ctx = run('hooks/session-start.mjs', { input: { cwd: root } }).json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /DLV-7 Outline border · 1\/2 items · 10d/);
  assert.match(ctx, /STALE/);
  assert.match(ctx, /1 pending decision/);
});

test('session-start hints at legacy docs before setup', () => {
  const root = repo();
  write(root, 'openspec/specs/button/spec.md', '# Button\n');
  const ctx = run('hooks/session-start.mjs', { input: { cwd: root } }).json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /Existing docs found: openspec/);
});

test('session-start stays under 10k characters with many deliveries', () => {
  const root = repo({});
  for (let i = 0; i < 40; i++) write(root, `.zero-friction/deliveries/D-${i}/plan.md`, `# D-${i} ${'long title '.repeat(20)}\n`);
  const ctx = run('hooks/session-start.mjs', { input: { cwd: root } }).json.hookSpecificOutput.additionalContext;
  assert.ok(ctx.length <= 10000, String(ctx.length));
  assert.match(ctx, /and 25 more/);
});

// ---- lint-file ----
test('lint-file exits 2 with the error when the edited file fails lint', () => {
  const root = project();
  write(root, 'src/a.js', 'const x = "BAD";\n');
  const r = run('hooks/lint-file.mjs', { input: { cwd: root, tool_name: 'Write', tool_input: { file_path: path.join(root, 'src/a.js') } } });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /found BAD in src\/a.js/);
});

test('lint-file passes clean files, unmatched files and unconfigured projects', () => {
  const root = project();
  write(root, 'src/ok.js', 'ok\n'); write(root, 'src/x.md', 'BAD\n');
  assert.equal(run('hooks/lint-file.mjs', { input: { cwd: root, tool_input: { file_path: 'src/ok.js' } } }).code, 0);
  assert.equal(run('hooks/lint-file.mjs', { input: { cwd: root, tool_input: { file_path: 'src/x.md' } } }).code, 0);
  const bare = repo(); write(bare, 'a.js', 'BAD');
  assert.equal(run('hooks/lint-file.mjs', { input: { cwd: bare, tool_input: { file_path: 'a.js' } } }).code, 0);
});

test('lint-file runs the formatter before lint', () => {
  const root = project({ commands: { formatFile: { '**/*.js': "node -e \"const f=process.argv[1];const fs=require('fs');fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace('BAD','ok'))\" {file}" }, lintFile: { '**/*.js': 'node tools/lint.cjs {file}' }, affectedChecks: [] } });
  write(root, 'b.js', 'BAD');
  assert.equal(run('hooks/lint-file.mjs', { input: { cwd: root, tool_input: { file_path: 'b.js' } } }).code, 0);
  assert.equal(fs.readFileSync(path.join(root, 'b.js'), 'utf8'), 'ok');
});

test('session start sweeps old clean worktrees made by worktree-create, keeps recent or dirty ones', async () => {
  const { sweepWorktrees } = await import('../../scripts/lib/worktrees.mjs');
  const root = project();
  const add = (name) => { const wt = path.join(root, '.claude', 'worktrees', name); git(root, 'worktree', 'add', '-q', '-b', name, wt); fs.writeFileSync(path.join(wt, '.zf-slot'), '{}'); return wt; };
  fs.appendFileSync(path.join(root, '.git', 'info', 'exclude'), '\n.zf-slot\n.claude/worktrees/\n');
  const old = add('old'); const dirty = add('dirty'); const recent = add('recent');
  fs.writeFileSync(path.join(dirty, 'x.txt'), 'wip');
  const past = (Date.now() - 7 * 3600e3) / 1000;
  for (const wt of [old, dirty]) {
    fs.utimesSync(path.join(wt, '.zf-slot'), past, past); fs.utimesSync(wt, past, past);
    const gitdir = git(wt, 'rev-parse', '--absolute-git-dir');
    for (const f of ['logs/HEAD', 'HEAD', 'index']) if (fs.existsSync(path.join(gitdir, f))) fs.utimesSync(path.join(gitdir, f), past, past);
  }
  assert.deepEqual(sweepWorktrees(root), ['old']);
  assert.ok(!fs.existsSync(old)); assert.ok(fs.existsSync(dirty)); assert.ok(fs.existsSync(recent));
});

// ---- exit-gate ----
test('exit-gate blocks while changed files fail the checks, then lets go after the limit', () => {
  const root = project();
  write(root, 'src/c.js', 'TYPEERR\n');
  const input = { cwd: root, session_id: `s-${Date.now()}`, hook_event_name: 'Stop' };
  const r1 = run('hooks/exit-gate.mjs', { input });
  assert.equal(r1.json.decision, 'block');
  assert.match(r1.json.reason, /attempt 1 of 2[\s\S]*type error in src\/c.js/);
  assert.match(r1.json.reason, /Your change touches: /);
  assert.match(r1.json.reason, /Do not edit a project you were not asked to change only to make the check pass/);
  assert.equal(run('hooks/exit-gate.mjs', { input }).json.decision, 'block');
  const r3 = run('hooks/exit-gate.mjs', { input });
  assert.equal(r3.code, 0); assert.equal(r3.json, null);
  assert.match(r3.stderr, /still failing after 2 attempts/);
});

test('exit-gate passes with no changes, clean changes or a read-only agent', () => {
  const root = project();
  assert.equal(run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: 'a' } }).stdout, '');
  write(root, 'src/fine.js', 'ok');
  assert.equal(run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: 'b' } }).stdout, '');
  write(root, 'src/bad.js', 'TYPEERR');
  assert.equal(run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: 'c', agent_type: 'zero-friction:reviewer' } }).stdout, '');
});

test('exit-gate also checks work already committed on a branch', () => {
  const root = project();
  git(root, 'checkout', '-q', '-b', 'feature');
  write(root, 'src/c.js', 'TYPEERR\n');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'wip');
  const r = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: `k-${Date.now()}`, hook_event_name: 'Stop' } });
  assert.equal(r.json?.decision, 'block');
  assert.match(r.json.reason, /src\/c.js/);
});

test('exit-gate ignores changes only inside .zero-friction', () => {
  const root = project();
  write(root, '.zero-friction/deliveries/X/plan.md', 'TYPEERR');
  assert.equal(run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: 'z' } }).stdout, '');
});

test('exit-gate ignores Markdown-only changes', () => {
  const root = project();
  write(root, 'AGENTS.md', 'TYPEERR\n');
  write(root, 'docs/specs/a/b/spec.md', 'TYPEERR\n');
  assert.equal(run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: 'md' } }).stdout, '');
});

// ---- write-guard ----
const guard = (input) => run('hooks/write-guard.mjs', { input }).json?.hookSpecificOutput?.permissionDecision || 'allow';

test('write-guard keeps reviewer and researcher read-only', () => {
  const root = repo();
  const rv = { cwd: root, agent_type: 'zero-friction:reviewer' };
  assert.equal(guard({ ...rv, tool_name: 'Edit', tool_input: { file_path: 'a.ts' } }), 'deny');
  assert.equal(guard({ ...rv, tool_name: 'Write', tool_input: { file_path: 'a.ts' } }), 'deny');
  for (const cmd of ['rm -rf src', 'echo x > a.txt', 'sed -i s/a/b/ f', 'git commit -m x', 'git checkout main', 'npm install left-pad', 'cat a | tee b', 'mv a b']) assert.equal(guard({ ...rv, tool_name: 'Bash', tool_input: { command: cmd } }), 'deny', cmd);
  for (const cmd of ['git diff main...HEAD', 'git log --oneline -5', 'cat a.ts 2>/dev/null', 'grep -rn foo src', 'npx vitest run src/a.spec.ts', 'ls > /dev/null']) assert.equal(guard({ ...rv, tool_name: 'Bash', tool_input: { command: cmd } }), 'allow', cmd);
  assert.equal(guard({ cwd: root, agent_type: 'zero-friction:researcher', tool_name: 'Write', tool_input: { file_path: 'x' } }), 'deny');
  // Another plugin's reviewer, or the project's own unprefixed one, is not this plugin's agent: no denial.
  for (const other of ['researcher', 'reviewer', 'other-plugin:reviewer']) assert.equal(guard({ cwd: root, agent_type: other, tool_name: 'Write', tool_input: { file_path: 'x' } }), 'allow', other);
});

test('write-guard keeps a worktree session inside its worktree, except the delivery folder', () => {
  const root = repo();
  const wt = path.join(root, '.claude/worktrees/D-1-select');
  fs.mkdirSync(wt, { recursive: true });
  assert.equal(guard({ cwd: wt, tool_name: 'Edit', tool_input: { file_path: path.join(wt, 'src/a.ts') } }), 'allow');
  assert.equal(guard({ cwd: wt, tool_name: 'Edit', tool_input: { file_path: 'src/a.ts' } }), 'allow');
  assert.equal(guard({ cwd: wt, tool_name: 'Edit', tool_input: { file_path: path.join(root, 'src/a.ts') } }), 'deny');
  assert.equal(guard({ cwd: wt, tool_name: 'Write', tool_input: { file_path: path.join(root, '.zero-friction/deliveries/D-1/select.md') } }), 'allow');
  assert.equal(guard({ cwd: path.join(wt, 'src'), tool_name: 'Write', tool_input: { file_path: '../../other/x.ts' } }), 'deny');
});

test('write-guard protects the main checkout from the implementer only when configured', () => {
  const off = repo({ protectMainCheckout: false });
  assert.equal(guard({ cwd: off, agent_type: 'zero-friction:implementer', tool_name: 'Edit', tool_input: { file_path: 'a.ts' } }), 'allow');
  const on = repo({ protectMainCheckout: true });
  assert.equal(guard({ cwd: on, agent_type: 'zero-friction:implementer', tool_name: 'Edit', tool_input: { file_path: 'a.ts' } }), 'deny');
  assert.equal(guard({ cwd: on, tool_name: 'Edit', tool_input: { file_path: 'a.ts' } }), 'allow');
});

test('write-guard denies a file write with the error when a rule throws, and lets a shell command through', () => {
  // Stands for a .git file the guard cannot read (worktree-paths.mjs reads it on every write).
  const preload = write(tmp('zf-preload-'), 'unreadable-git.mjs', "import fs from 'node:fs';\nimport path from 'node:path';\nconst read = fs.readFileSync;\nfs.readFileSync = function (p, ...rest) {\n  if (typeof p === 'string' && path.basename(p) === '.git') { const e = new Error(`EACCES: permission denied, open '${p}'`); e.code = 'EACCES'; throw e; }\n  return read.call(this, p, ...rest);\n};\n");
  const wt = tmp('zf-wt-');
  write(wt, '.git', 'gitdir: ../elsewhere/.git/worktrees/wt\n');
  const env = { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` };
  const edit = run('hooks/write-guard.mjs', { input: { cwd: wt, tool_name: 'Edit', tool_input: { file_path: path.join(wt, 'a.ts') } }, env });
  assert.equal(edit.code, 0, edit.stderr);
  assert.equal(edit.json?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.match(edit.json.hookSpecificOutput.permissionDecisionReason, /internal error \(EACCES: permission denied, open '.*\.git'\)/);
  const bash = run('hooks/write-guard.mjs', { input: { cwd: wt, tool_name: 'Bash', tool_input: { command: 'git status' } }, env });
  assert.equal(bash.code, 0, bash.stderr);
  assert.equal(bash.stdout, '');
});

// ---- report-format ----
test('report-format blocks an implementer report without the required sections', () => {
  const input = { agent_type: 'zero-friction:implementer', session_id: `r-${Date.now()}`, agent_id: 'a1', last_assistant_message: 'All done! Nenhuma pergunta.' };
  const r = run('hooks/report-format.mjs', { input });
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /Missing: Done, Pending decisions, Files, Public API changed/);
});

test('report-format accepts markdown sections or JSON keys and ignores other agents', () => {
  const md = '## Done\nx\n\n## Pending decisions\nnone\n\n## Files\na.ts\n\n## Public API changed\nno';
  assert.equal(run('hooks/report-format.mjs', { input: { agent_type: 'zero-friction:implementer', last_assistant_message: md } }).stdout, '');
  const json = '{"done":"x","pendingDecisions":[],"files":[],"publicApiChanged":false}';
  assert.equal(run('hooks/report-format.mjs', { input: { agent_type: 'zero-friction:implementer', last_assistant_message: json } }).stdout, '');
  assert.equal(run('hooks/report-format.mjs', { input: { agent_type: 'zero-friction:reviewer', last_assistant_message: '## Findings\nnone\n## Pending decisions\nnone\n## Rules applied\nrepo-angular' } }).stdout, '');
  // Another plugin's agent of the same name, or an unprefixed one, is not held to this plugin's report format.
  assert.equal(run('hooks/report-format.mjs', { input: { agent_type: 'other:reviewer', session_id: `other-${Date.now()}`, last_assistant_message: 'free text' } }).stdout, '');
  assert.equal(run('hooks/report-format.mjs', { input: { agent_type: 'implementer', session_id: `bare-${Date.now()}`, last_assistant_message: 'free text' } }).stdout, '');
  // The reviewer says which project rules it read, so the person sees the rules the review really used.
  assert.match(run('hooks/report-format.mjs', { input: { agent_type: 'zero-friction:reviewer', session_id: `rules-${Date.now()}`, last_assistant_message: '## Findings\nnone\n## Pending decisions\nnone' } }).json.reason, /Rules applied/);
  assert.equal(run('hooks/report-format.mjs', { input: { agent_type: 'Explore', last_assistant_message: 'free text' } }).stdout, '');
});

test('report-format gives up after two refusals so an agent cannot loop', () => {
  const input = { agent_type: 'zero-friction:researcher', session_id: `loop-${Date.now()}`, agent_id: 'x', last_assistant_message: 'text' };
  assert.equal(run('hooks/report-format.mjs', { input }).json.decision, 'block');
  assert.equal(run('hooks/report-format.mjs', { input }).json.decision, 'block');
  assert.equal(run('hooks/report-format.mjs', { input }).stdout, '');
});

test('report-format checks a SubagentHandback report before it goes and denies one without the sections', () => {
  const sid = `hb-${Date.now()}`;
  const pre = (message, agent_id = 'h1') => ({ hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', agent_type: 'zero-friction:researcher', session_id: sid, agent_id, tool_input: { message } });
  const bad = run('hooks/report-format.mjs', { input: pre('All done.') }).json.hookSpecificOutput;
  assert.equal(bad.permissionDecision, 'deny');
  assert.match(bad.permissionDecisionReason, /Missing: Findings, Sources/);
  assert.match(bad.permissionDecisionReason, /SubagentHandback again/);
  assert.equal(run('hooks/report-format.mjs', { input: pre('## Findings\nx\n## Sources\nhttps://a.example') }).stdout, '');
  // After a handback the last message is only the closing words: SubagentStop lets it end.
  assert.equal(run('hooks/report-format.mjs', { input: { hook_event_name: 'SubagentStop', agent_type: 'zero-friction:researcher', session_id: sid, agent_id: 'h1', last_assistant_message: 'Handed back.' } }).stdout, '');
  // The mark is used once: a later stop of the same agent without a report is checked again.
  assert.equal(run('hooks/report-format.mjs', { input: { hook_event_name: 'SubagentStop', agent_type: 'zero-friction:researcher', session_id: sid, agent_id: 'h1', last_assistant_message: 'x' } }).json.decision, 'block');
  // Other tools and other agents pass untouched.
  assert.equal(run('hooks/report-format.mjs', { input: { ...pre('x'), tool_name: 'Bash' } }).stdout, '');
  assert.equal(run('hooks/report-format.mjs', { input: { ...pre('x'), agent_type: 'Explore' } }).stdout, '');
});

test('report-format gives up on a SubagentHandback after two denials, and reads a passing handback from the transcript', () => {
  const sid = `hb2-${Date.now()}`;
  const pre = { hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', agent_type: 'zero-friction:reviewer', session_id: sid, agent_id: 'h2', tool_input: { message: 'short' } };
  assert.equal(run('hooks/report-format.mjs', { input: pre }).json.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(run('hooks/report-format.mjs', { input: pre }).json.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(run('hooks/report-format.mjs', { input: pre }).stdout, '');
  // No mark (another agent id), but the transcript holds a handback with the sections.
  const dir = tmp('zf-tr-');
  const transcript = path.join(dir, 'agent.jsonl');
  const report = '## Findings\nnone\n## Pending decisions\nnone\n## Rules applied\nrepo-angular';
  fs.writeFileSync(transcript, [
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'review' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'SubagentHandback', input: { message: report } }] } }),
  ].join('\n') + '\n');
  const stop = { hook_event_name: 'SubagentStop', agent_type: 'zero-friction:reviewer', session_id: sid, agent_id: 'h3', last_assistant_message: 'Done.', agent_transcript_path: transcript };
  assert.equal(run('hooks/report-format.mjs', { input: stop }).stdout, '');
  // A transcript whose handback lacks the sections does not count.
  fs.writeFileSync(transcript, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'SubagentHandback', input: { message: 'nope' } }] } }) + '\n');
  assert.equal(run('hooks/report-format.mjs', { input: { ...stop, agent_id: 'h4' } }).json.decision, 'block');
});

test('hooks.json runs the base rules on every way a session starts, a fork included', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks/hooks.json'), 'utf8')).hooks;
  const start = hooks.SessionStart.find((e) => e.hooks.some((h) => h.command.includes('session-start.mjs')));
  assert.deepEqual(start.matcher.split('|').sort(), ['clear', 'compact', 'fork', 'resume', 'startup']);
  assert.ok(hooks.PreToolUse.some((e) => e.matcher === 'SubagentHandback' && e.hooks.some((h) => h.command.includes('report-format.mjs'))));
});

// ---- worktree-create ----
test('worktree-create makes the worktree, copies ignored files, assigns slots and prints only the path', () => {
  const root = repo({ worktree: { portBase: 7000, portsPerSlot: 10, install: 'node -e "console.log(\'installed\')"' } });
  write(root, '.gitignore', '.env\n'); write(root, '.env', 'SECRET=1\n'); write(root, '.worktreeinclude', '# comment\n.env\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'wt');
  const r1 = run('hooks/worktree-create.mjs', { input: { name: 'a', cwd: root } });
  assert.equal(r1.code, 0, r1.stderr);
  const wt = r1.stdout.trim();
  assert.equal(wt, path.join(root, '.claude/worktrees/a'));
  assert.equal(r1.stdout.trim().split('\n').length, 1);
  assert.match(r1.stderr, /installed/);
  assert.equal(fs.readFileSync(path.join(wt, '.env'), 'utf8'), 'SECRET=1\n');
  assert.equal(git(wt, 'rev-parse', '--abbrev-ref', 'HEAD'), 'a');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(wt, '.zf-slot'), 'utf8')).ports.storybook, 7010);
  assert.equal(git(wt, 'status', '--porcelain'), '');
  const r2 = run('hooks/worktree-create.mjs', { args: ['--name', 'b'], cwd: root });
  assert.equal(JSON.parse(fs.readFileSync(path.join(r2.stdout.trim(), '.zf-slot'), 'utf8')).slot, 2);
  const again = run('hooks/worktree-create.mjs', { input: { name: 'a', cwd: root } });
  assert.equal(again.stdout.trim(), wt);
});

test('worktree-create copies only ignored files the include list names, at any depth, never node_modules', async () => {
  const { includedFiles } = await import('../../hooks/worktree-create.mjs');
  const root = repo();
  write(root, '.gitignore', '.env\nnode_modules/\ndist/\nnotes.txt\n');
  write(root, '.env', 'A\n'); write(root, 'apps/web/.env', 'B\n'); write(root, 'node_modules/x/.env', 'C\n');
  write(root, 'dist/big.js', 'x'); write(root, 'notes.txt', 'n'); write(root, 'tracked.env.example', 'e');
  write(root, '.worktreeinclude', '.env\n/dist/\n');
  assert.deepEqual(includedFiles(root).sort(), ['.env', 'apps/web/.env', 'dist/big.js']);
});

test('worktree-create fails with a non-zero exit outside git or with a bad name', () => {
  const r = run('hooks/worktree-create.mjs', { input: { name: '../evil', cwd: repo() } });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /Invalid worktree name/);
});

test('hooks.json points at scripts that exist', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks/hooks.json'), 'utf8')).hooks;
  for (const entries of Object.values(hooks)) for (const e of entries) for (const h of e.hooks) {
    const rel = h.command.match(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)/)[1];
    assert.ok(fs.existsSync(path.join(PLUGIN, rel)), rel);
  }
});

// ---- worktree-remove ----
test('worktree-remove removes a clean worktree and its branch when the branch has no own commits', () => {
  const root = repo();
  const wt = run('hooks/worktree-create.mjs', { input: { name: 'clean', cwd: root } }).stdout.trim();
  const r = run('hooks/worktree-remove.mjs', { input: { worktree_path: wt, cwd: root, hook_event_name: 'WorktreeRemove' } });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(!fs.existsSync(wt));
  assert.equal(git(root, 'branch', '--list', 'clean'), '');
});

test('worktree-remove keeps the branch of a worktree with commits, and keeps a worktree with uncommitted changes', () => {
  const root = repo();
  const done = run('hooks/worktree-create.mjs', { input: { name: 'done', cwd: root } }).stdout.trim();
  write(done, 'src/new.js', 'x'); git(done, 'add', '-A'); git(done, 'commit', '-q', '-m', 'work');
  assert.equal(run('hooks/worktree-remove.mjs', { input: { worktree_path: done, cwd: root } }).code, 0);
  assert.ok(!fs.existsSync(done));
  assert.match(git(root, 'branch', '--list', 'done'), /done/);
  const dirty = run('hooks/worktree-create.mjs', { input: { name: 'dirty', cwd: root } }).stdout.trim();
  write(dirty, 'src/wip.js', 'x');
  const r = run('hooks/worktree-remove.mjs', { input: { worktree_path: dirty, cwd: root } });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /uncommitted/);
  assert.ok(fs.existsSync(path.join(dirty, 'src/wip.js')));
});

test('lint-file and the exit gate use the commands of the edited file\'s project', () => {
  const root = repo({
    commands: { lintFile: { '**/*.js': 'node -e "process.exit(0)"' }, affectedChecks: ['node -e "process.exit(0)"'] },
    projects: [{ name: 'root', path: '.', type: 'app' }, { name: 'strict', path: 'libs/strict', type: 'library', commands: { lintFile: { 'src/**/*.js': 'node -e "console.log(\'strict lint failed\');process.exit(1)"' }, affectedChecks: ['node -e "console.log(\'strict check: \'+process.argv.slice(1).join(\' \'));process.exit(1)" {files}'] } }],
  });
  write(root, 'src/a.js', 'x\n'); write(root, 'libs/strict/src/b.js', 'x\n');
  assert.equal(run('hooks/lint-file.mjs', { input: { cwd: root, tool_input: { file_path: 'src/a.js' } } }).code, 0);
  const r = run('hooks/lint-file.mjs', { input: { cwd: root, tool_input: { file_path: 'libs/strict/src/b.js' } } });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /strict lint failed/);
  const g = run('hooks/exit-gate.mjs', { input: { cwd: root, hook_event_name: 'Stop', session_id: 'proj' } });
  assert.match(g.stdout + g.stderr, /strict check: libs\/strict\/src\/b\.js/);
  assert.doesNotMatch(g.stdout + g.stderr, /strict check:[^\n]*src\/a\.js/);
});

// ---- review fixes (0.5.1) ----
test('report-format accepts the run-delivery JSON, which has summary in place of done', () => {
  const json = '{"status":"done","summary":"x","pendingDecisions":[],"blockFile":"a.md","branch":"b","files":[],"publicApiChanged":false}';
  assert.equal(run('hooks/report-format.mjs', { input: { agent_type: 'zero-friction:implementer', last_assistant_message: json } }).stdout, '');
});

test('exit-gate leaves deleted files out of the checks', () => {
  const root = project({ commands: { lintFile: {}, formatFile: {}, affectedChecks: ['ls {files}'] } });
  git(root, 'rm', '-q', 'tools/check.cjs');
  write(root, 'src/kept.js', 'ok\n');
  const r = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: `del-${Date.now()}`, hook_event_name: 'Stop' } });
  assert.notEqual(r.json?.decision, 'block', r.stdout);
});

test('hooks stay quiet on an invalid config; config.mjs reports it without a stack trace', () => {
  const root = repo();
  write(root, '.zero-friction/config.json', '{ not json');
  write(root, 'src/a.js', 'x\n');
  assert.equal(run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: 'bad' } }).code, 0);
  assert.equal(run('hooks/lint-file.mjs', { input: { cwd: root, tool_input: { file_path: path.join(root, 'src/a.js') } } }).code, 0);
  const v = run('config/config.mjs', { args: ['validate'], cwd: root });
  assert.equal(v.code, 1); assert.match(v.stderr, /^error: /); assert.doesNotMatch(v.stderr, /at .*\.mjs:\d+/);
});

test('write-guard lets read-only commands with => and git worktree list through', async () => {
  const { isWriteShell } = await import('../../hooks/write-guard.mjs');
  assert.equal(isWriteShell('rg "=>" src'), false);
  assert.equal(isWriteShell('git worktree list'), false);
  assert.equal(isWriteShell('git worktree add x'), true);
  assert.equal(isWriteShell('echo a > f'), true);
});

test('removing a worktree first copies its finished block files to the main checkout', async () => {
  const { removeWorktree } = await import('../../scripts/lib/worktrees.mjs');
  const root = repo({});
  write(root, '.gitignore', '.zero-friction/deliveries/\n.claude/worktrees/\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'ignore');
  const wt = path.join(root, '.claude', 'worktrees', 'blk');
  git(root, 'worktree', 'add', '-q', '-b', 'worktree-blk', wt);
  write(wt, '.zero-friction/deliveries/DLV-9/main.md', '# Block: main\n\nStatus: needs-decision\n');
  assert.equal(removeWorktree(wt).removed, true);
  assert.match(fs.readFileSync(path.join(root, '.zero-friction/deliveries/DLV-9/main.md'), 'utf8'), /needs-decision/);
});

test('worktree-create starts a new branch from the remote: the published branch when it exists, else the default branch', () => {
  const origin = tmp('zf-origin-'); git(origin, 'init', '-q', '--bare', '-b', 'main');
  const root = repo({ version: 1, worktree: { remotePrefix: 'feature/' } });
  git(root, 'remote', 'add', 'origin', origin);
  git(root, 'push', '-q', 'origin', 'main');
  // Someone else pushed to main and published feature/DEV-7; the local main has an unpushed commit.
  const other = tmp('zf-other-'); git(other, 'clone', '-q', origin, '.');
  git(other, 'config', 'user.email', 'o@x'); git(other, 'config', 'user.name', 'O');
  write(other, 'remote.txt', 'r\n'); git(other, 'add', '-A'); git(other, 'commit', '-q', '-m', 'remote'); git(other, 'push', '-q', 'origin', 'main');
  git(other, 'checkout', '-q', '-b', 'feature/DEV-7'); write(other, 'f.txt', 'f\n'); git(other, 'add', '-A'); git(other, 'commit', '-q', '-m', 'feature'); git(other, 'push', '-q', 'origin', 'feature/DEV-7');
  write(root, 'local.txt', 'l\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'local only');

  const a = run('hooks/worktree-create.mjs', { args: ['--name', 'DEV-9'], cwd: root });
  assert.equal(a.code, 0, a.stderr);
  const wa = a.stdout.trim();
  assert.equal(git(wa, 'rev-parse', '--abbrev-ref', 'HEAD'), 'DEV-9', 'the name alone, no worktree- prefix');
  assert.ok(fs.existsSync(path.join(wa, 'remote.txt')) && !fs.existsSync(path.join(wa, 'local.txt')), 'from origin/main after a fetch, not the local HEAD');
  assert.match(a.stderr, /1 local commit\(s\) on HEAD are not in it/);

  const b = run('hooks/worktree-create.mjs', { args: ['--name', 'DEV-7'], cwd: root });
  const wb = b.stdout.trim();
  assert.ok(fs.existsSync(path.join(wb, 'f.txt')), 'from the published feature/DEV-7');
  assert.equal(git(wb, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/feature/DEV-7');

  write(root, '.zero-friction/config.json', JSON.stringify({ version: 1, worktree: { base: 'head', branchPrefix: 'wt/' } }));
  const c = run('hooks/worktree-create.mjs', { args: ['--name', 'x'], cwd: root });
  const wc = c.stdout.trim();
  assert.equal(git(wc, 'rev-parse', '--abbrev-ref', 'HEAD'), 'wt/x');
  assert.ok(fs.existsSync(path.join(wc, 'local.txt')), 'base head keeps the local start');
  // No remote: HEAD, and stderr says so.
  const lone = repo({ version: 1 });
  const d = run('hooks/worktree-create.mjs', { args: ['--name', 'y'], cwd: lone });
  assert.equal(d.code, 0); assert.match(d.stderr, /no origin remote; started from HEAD/);
  // A branch already checked out elsewhere is refused with a clear message.
  const e = run('hooks/worktree-create.mjs', { args: ['--name', 'main'], cwd: lone });
  assert.notEqual(e.code, 0); assert.match(e.stderr, /already checked out/);
});

test('worktree-create builds the codegraph index when the main checkout has one; worktree.codegraph false skips it', async () => {
  const { wantsIndex } = await import('../../hooks/worktree-create.mjs');
  const root = repo({ version: 1 });
  assert.equal(wantsIndex(root, {}), false);
  fs.mkdirSync(path.join(root, '.codegraph'));
  assert.equal(wantsIndex(root, {}), true);
  assert.equal(wantsIndex(root, { worktree: { codegraph: false } }), false);
  assert.equal(wantsIndex(root, { addons: { codegraph: { enabled: false } } }), false);
  const bin = tmp('zf-cgbin-');
  const f = write(bin, 'codegraph', `#!${process.execPath}\nrequire('fs').mkdirSync('.codegraph', { recursive: true }); require('fs').writeFileSync('.codegraph/args', process.argv.slice(2).join(' '));`);
  fs.chmodSync(f, 0o755);
  const r = run('hooks/worktree-create.mjs', { args: ['--name', 'cg'], cwd: root, env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(r.stdout.trim(), '.codegraph', 'args'), 'utf8'), 'init --yes');
});

test('worktrees made outside the plugin get their own slot, marked adopted, and are never swept', async () => {
  const { adoptWorktrees, sweepWorktrees } = await import('../../scripts/lib/worktrees.mjs');
  const root = repo({ version: 1 });
  const made = run('hooks/worktree-create.mjs', { args: ['--name', 'ours'], cwd: root }).stdout.trim();
  const byHand = path.join(tmp('zf-hand-'), 'wt');
  git(root, 'worktree', 'add', '-q', '-b', 'hand', byHand);
  const adopted = adoptWorktrees(root, { worktree: { portBase: 6100, portsPerSlot: 10 } });
  assert.deepEqual(adopted.map((a) => [path.basename(a.path), a.slot]), [['wt', 2]]);
  const slot = JSON.parse(fs.readFileSync(path.join(byHand, '.zf-slot'), 'utf8'));
  assert.equal(slot.adopted, true); assert.equal(slot.ports.storybook, 6120);
  assert.equal(git(byHand, 'status', '--porcelain'), '', '.zf-slot kept out of git status');
  assert.deepEqual(adoptWorktrees(root, {}), [], 'nothing left to adopt');
  const inside = path.join(root, '.claude', 'worktrees', 'old');
  git(root, 'worktree', 'add', '-q', '-b', 'old', inside);
  adoptWorktrees(root, {});
  assert.deepEqual(sweepWorktrees(root, Date.now() + 48 * 3600e3), ['ours'], 'the adopted one is never removed');
  assert.ok(fs.existsSync(inside));
  void made;
});

test('ports reserves a slot for a worktree made by hand instead of reusing the main checkout\'s ports', () => {
  const root = repo({ version: 1, worktree: { portBase: 9000, portsPerSlot: 10 } });
  const wt = path.join(tmp('zf-hand-'), 'wt');
  git(root, 'worktree', 'add', '-q', '-b', 'hand2', wt);
  const r = run('delivery/ports.mjs', { args: ['--json'], cwd: wt });
  assert.equal(JSON.parse(r.stdout).slot, 1);
  assert.equal(JSON.parse(r.stdout).ports.storybook, 9010);
  assert.equal(JSON.parse(run('delivery/ports.mjs', { args: ['--json'], cwd: root }).stdout).slot, 0);
});

test('session start leaves the base rules out for an eval run that asks (ZF_CORE_RULES=off)', async () => {
  const { buildContext } = await import('../../hooks/session-start.mjs');
  const root = project();
  assert.match(buildContext(root), /zero-friction base rules/);
  assert.doesNotMatch(buildContext(root, Date.now(), { ZF_CORE_RULES: 'off' }), /zero-friction base rules/);
});

// ---- known failures ----
const OUTSIDE = "const fs=require('fs'); let fail=false; if(fs.existsSync('tools/stale.flag')){console.error('error TS6305: Output file '+process.cwd()+'/dist/out-tsc/lumen/tokens.d.ts has not been built from source.');console.error('Failed tasks:');console.error('- figma-export:typecheck');fail=true} const bad=process.argv.slice(2).filter(f=>fs.existsSync(f)&&fs.readFileSync(f,'utf8').includes('TYPEERR')); if(bad.length){console.error('error type error in '+bad.join(','));fail=true} process.exit(fail?1:0)";
function outsideProject() {
  const root = repo(cfg({ maxGateAttempts: 3 }));
  write(root, 'tools/lint.cjs', LINT);
  write(root, 'tools/check.cjs', OUTSIDE);
  write(root, 'tools/stale.flag', '1\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'tools');
  write(root, 'src/a.js', 'ok\n');
  return root;
}

test('known failures: an accepted failure outside the work stops blocking after one note; a new error still blocks', () => {
  const root = outsideProject();
  const input = { cwd: root, session_id: `k-${Date.now()}`, hook_event_name: 'Stop' };
  const first = run('hooks/exit-gate.mjs', { input });
  assert.equal(first.json.decision, 'block');
  assert.match(first.json.reason, /known-failures\.mjs" add --reason/);
  assert.equal(run('checks/known-failures.mjs', { cwd: root, args: ['add'] }).code, 1, 'a reason is required');
  const add = run('checks/known-failures.mjs', { cwd: root, args: ['add', '--reason', 'typecheck do figma corrigido à parte', '--by', 'Vitor'] });
  assert.equal(add.code, 0, add.stderr);
  assert.match(add.stdout, /known failure \w+ until \d{4}-\d{2}-\d{2}/);
  const note = run('hooks/exit-gate.mjs', { input });
  assert.equal(note.json.decision, 'block');
  assert.match(note.json.reason, /accepted as outside this work[\s\S]*typecheck do figma corrigido à parte[\s\S]*Vitor/);
  const pass = run('hooks/exit-gate.mjs', { input });
  assert.equal(pass.code, 0); assert.equal(pass.json, null, 'no loop: the note shows once');
  write(root, 'src/a.js', 'TYPEERR\n');
  const fresh = run('hooks/exit-gate.mjs', { input: { ...input, session_id: `k2-${Date.now()}` } });
  assert.equal(fresh.json.decision, 'block', 'a new error line blocks even with the known one present');
  assert.match(fresh.json.reason, /type error in src\/a\.js/);
});

test('known failures: the record matches the same error from another worktree path, and expires', async () => {
  const { errorLines, addKnown, classify, readKnown, storeFile } = await import('../../scripts/checks/known-failures.mjs');
  const root = repo({});
  const out = (r) => `error TS6305: Output file '${r}/dist/out-tsc/lumen/tokens.d.ts' has not been built.\n> nx run figma:typecheck took 3.2s\n- figma-export:typecheck\n`;
  assert.deepEqual(errorLines(out(root), root), ["error TS6305: Output file '<root>/dist/out-tsc/lumen/tokens.d.ts' has not been built.", '- figma-export:typecheck']);
  const rec = addKnown(root, { check: 'nx affected -t typecheck', output: out(root), reason: 'fix apart', days: 90 });
  const days = (Date.parse(rec.expires) - Date.parse(rec.since)) / 86400000;
  assert.equal(days, 30, 'capped at 30 days');
  assert.ok(storeFile(root).includes(`${path.sep}.git${path.sep}`), 'kept in git, never committed');
  assert.deepEqual(classify(root, 'nx affected -t typecheck', out(root)).unknown, []);
  assert.equal(classify(root, 'another command', out(root)).unknown.length, 2, 'bound to its own check');
  assert.equal(classify(root, 'nx affected -t typecheck', 'something broke without the usual words').unknown.length, 1, 'no error line: blocks');
  const later = Date.now() + 31 * 86400000;
  const k = classify(root, 'nx affected -t typecheck', out(root), later);
  assert.equal(k.unknown.length, 2); assert.equal(k.stale[0].id, rec.id);
  assert.equal(readKnown(root).length, 1);
});

// ---- exit-gate: what one session and its agents wrote ----
test('exit-gate counts from where the session started on a branch with no recorded start', () => {
  const root = project({ files: { unitFolders: false } });
  git(root, 'checkout', '-q', '-b', 'ACME-100');
  write(root, 'src/old.js', 'TYPEERR\n');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'issue work from before the session');
  const session_id = `start-${Date.now()}`;
  run('hooks/session-start.mjs', { input: { cwd: root, session_id, hook_event_name: 'SessionStart', source: 'startup' } });
  write(root, 'src/new.js', 'ok\n');
  assert.equal(run('hooks/exit-gate.mjs', { input: { cwd: root, session_id, hook_event_name: 'Stop' } }).stdout, '', 'the branch\'s older commit is not this session\'s');
  write(root, 'src/new.js', 'TYPEERR\n');
  const r = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id, hook_event_name: 'Stop' } });
  assert.equal(r.json?.decision, 'block');
  assert.match(r.json.reason, /src\/new\.js/);
  assert.doesNotMatch(r.json.reason, /src\/old\.js/);
  const other = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: `none-${Date.now()}`, hook_event_name: 'Stop' } });
  assert.match(other.json.reason, /src\/old\.js/, 'without a session record the branch counts from the default branch, as before');
});

test('exit-gate holds a subagent to the files it wrote, and the session leaves out a running agent\'s files', () => {
  const root = project();
  const session_id = `agents-${Date.now()}`;
  const wrote = (agent_id, rel, text) => {
    write(root, rel, text);
    run('hooks/lint-file.mjs', { input: { cwd: root, session_id, agent_id, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: path.join(root, rel) } } });
  };
  wrote('a1', 'src/a.js', 'ok\n');
  wrote('a2', 'src/b.js', 'TYPEERR\n');
  assert.equal(run('hooks/exit-gate.mjs', { input: { cwd: root, session_id, agent_id: 'a1', hook_event_name: 'SubagentStop' } }).stdout, '', 'a1 is not blocked by a2\'s file');
  assert.equal(run('hooks/exit-gate.mjs', { input: { cwd: root, session_id, hook_event_name: 'Stop' } }).stdout, '', 'a2 still runs, so the session does not answer for its file');
  const a2 = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id, agent_id: 'a2', hook_event_name: 'SubagentStop' } });
  assert.equal(a2.json?.decision, 'block');
  assert.match(a2.json.reason, /src\/b\.js/);
  const main = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id, hook_event_name: 'Stop' } });
  assert.equal(main.json?.decision, 'block', 'once a2 stopped, its file is the session\'s too');
});

test('write-guard turns away an in-place shell edit every time until the command says why', async () => {
  const { editShell } = await import('../../hooks/write-guard.mjs');
  assert.equal(editShell("sed -i 's/a/b/' src/a.ts"), 'sed -i');
  assert.equal(editShell("node -e \"require('fs').writeFileSync('a.ts','x')\""), 'node writing files');
  assert.equal(editShell("python -c \"open('a.ts','w').write('x')\""), 'python writing files');
  assert.equal(editShell('node scripts/check.mjs'), null);
  assert.equal(editShell("sed -n '1,5p' a.ts"), null);
  const root = project();
  const input = { cwd: root, session_id: `sh-${Date.now()}`, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: "sed -i 's/a/b/' src/a.js" } };
  const first = run('hooks/write-guard.mjs', { input });
  assert.equal(first.json?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.match(first.json.hookSpecificOutput.permissionDecisionReason, /Edit and Write tools/);
  assert.equal(run('hooks/write-guard.mjs', { input }).json?.hookSpecificOutput?.permissionDecision, 'deny', 'a second try with no reason is the same edit');
  const why = { ...input, tool_input: { command: `ZF_EDIT_REASON="400 generated files" sed -i 's/a/b/' src/a.js` } };
  assert.equal(run('hooks/write-guard.mjs', { input: why }).json, null, 'with its reason it goes through');
  assert.equal(run('hooks/write-guard.mjs', { input: { ...input, cwd: repo(), session_id: `sh2-${Date.now()}` } }).json, null, 'not in a project that is not set up');
  // A script written elsewhere and then run with node <file>.
  const dir = tmp('zf-run-');
  write(dir, 'split.mjs', "import fs from 'node:fs'; fs.writeFileSync('src/a.js', 'x');\n");
  const runIt = { ...input, tool_input: { command: `node ${path.join(dir, 'split.mjs')}` } };
  assert.equal(run('hooks/write-guard.mjs', { input: runIt }).json?.hookSpecificOutput?.permissionDecision, 'deny');
  write(dir, 'split.mjs', "// zf-edit-reason: moves 300 Java packages\nimport fs from 'node:fs'; fs.writeFileSync('src/a.js', 'x');\n");
  assert.equal(run('hooks/write-guard.mjs', { input: runIt }).json, null);
  assert.equal(run('hooks/write-guard.mjs', { input: { ...input, tool_input: { command: `node "${path.join(PLUGIN, 'scripts', 'worktree', 'wt.mjs')}" list` } } }).json, null, 'the plugin\'s own scripts');
  // A scratch script outside every checkout that names none and is run from outside them writes nothing of the project.
  write(dir, 'own.mjs', "import fs from 'node:fs'; fs.writeFileSync('out.txt', 'x');\n");
  const away = { ...input, cwd: dir, tool_input: { command: `node ${path.join(dir, 'own.mjs')}` } };
  assert.equal(run('hooks/write-guard.mjs', { input: away }).json, null);
  // In place on a file no formatFile or lintFile glob matches (*.md here): the hook would check nothing.
  assert.equal(run('hooks/write-guard.mjs', { input: { ...input, tool_input: { command: "sed -i 's/a/b/' README.md" } } }).json, null);
  // No formatFile or lintFile at all: nothing to hold.
  const bare = repo({ commands: { affectedChecks: ['true'] } });
  assert.equal(run('hooks/write-guard.mjs', { input: { ...input, cwd: bare } }).json, null);
  assert.equal(run('hooks/write-guard.mjs', { input: { ...input, cwd: bare, tool_input: { command: "node -e \"require('fs').writeFileSync('a.js','x')\"" } } }).json, null);
});

test('exit-gate keeps the session start after the branch\'s one commit is amended', async () => {
  const { sessionBase, recordSessionStart } = await import('../../scripts/lib/session-work.mjs');
  const root = project();
  git(root, 'checkout', '-q', '-b', 'ACME-100');
  write(root, 'src/old.js', 'old\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'the branch\'s one commit');
  const sid = `amend-${Date.now()}`;
  const start = recordSessionStart(root, sid).head;
  write(root, 'src/new.js', 'new\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '--amend', '--no-edit');
  const own = git(root, 'merge-base', 'main', 'HEAD');
  assert.equal(sessionBase(root, sid, own), start, 'the amended start still counts');
});

test('write-guard turns away a helper script that writes files in a scratch folder of the project until it says why', async () => {
  const { editScript } = await import('../../hooks/write-guard.mjs');
  assert.equal(editScript('/tmp/split.mjs', "fs.writeFileSync('libs/a.ts', x)"), true);
  assert.equal(editScript('/tmp/read.mjs', "fs.readFileSync('a')"), false);
  assert.equal(editScript('/tmp/notes.md', 'writeFileSync'), false);
  const root = project();
  const input = { cwd: root, session_id: `scr-${Date.now()}`, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(root, 'tmp', 'split.mjs'), content: "import fs from 'node:fs'; fs.writeFileSync('src/a.js', 'x');" } };
  assert.equal(run('hooks/write-guard.mjs', { input }).json?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.equal(run('hooks/write-guard.mjs', { input }).json?.hookSpecificOutput?.permissionDecision, 'deny', 'again with no reason');
  const why = { ...input, tool_input: { ...input.tool_input, content: `// zf-edit-reason: renames 200 files\n${input.tool_input.content}` } };
  assert.equal(run('hooks/write-guard.mjs', { input: why }).json, null);
  // Writing the script outside every checkout changes none: it is looked at when it runs.
  const outside = { ...input, tool_input: { ...input.tool_input, file_path: path.join(tmp('zf-scr-'), 'split.mjs') } };
  assert.equal(run('hooks/write-guard.mjs', { input: outside }).json, null);
  // A project whose files no hook formats or lints: nothing to hold.
  const bare = repo({ commands: { affectedChecks: ['true'] } });
  assert.equal(run('hooks/write-guard.mjs', { input: { ...input, cwd: bare, tool_input: { ...input.tool_input, file_path: path.join(bare, 'tmp', 'split.mjs') } } }).json, null);
  const inProject = { ...input, session_id: `scr2-${Date.now()}`, tool_input: { file_path: path.join(root, 'tools/gen.mjs'), content: input.tool_input.content } };
  assert.equal(run('hooks/write-guard.mjs', { input: inProject }).json, null, 'a real script of the project is fine');
});

test('write-guard leaves the project\'s own code and later commands alone', async () => {
  const { editShell, isScratch } = await import('../../hooks/write-guard.mjs');
  assert.equal(editShell('node -p 1; grep -rn writeFileSync src'), null);
  assert.equal(editShell("git commit -m 'guard: deny node -e with writeFileSync'"), null);
  assert.equal(editShell("node - <<'EOF'\nfs.writeFileSync('a')\nEOF"), 'node writing files');
  const root = '/r/app'; const sib = '/r/worktrees/app/X';
  assert.equal(isScratch('/r/app/scripts/clean-tmp.mjs', [root, sib]), false);
  assert.equal(isScratch('/r/app/src/temp-files.ts', [root, sib]), false);
  assert.equal(isScratch('/r/worktrees/app/X/src/store.ts', [root, sib]), false, 'a sibling worktree is the project');
  assert.equal(isScratch('/r/app/tmp/split.mjs', [root]), true);
  assert.equal(isScratch('/elsewhere/split.mjs', [root]), true);
  assert.equal(isScratch('/plugins/zf/scripts/wt.mjs', [root], ['/plugins/zf']), false);
});
