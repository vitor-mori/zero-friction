import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp } from './helpers.mjs';
import { trackCall, trackDenial, trackGateBlock, gateStarted, sessionEnded, sweepFlow, manualStep, subcommandOf, SIGNATURES, SAME_CALL, GATE_BLOCKS, CALL_WINDOW } from '../../scripts/telemetry/telemetry/flow.mjs';
import { readEvents, telemetryDir } from '../../scripts/telemetry/telemetry/store.mjs';
import { groupEvents, reportable, payloadOf, issueTitle, MAX_PER_SEND } from '../../scripts/telemetry/telemetry/report.mjs';
import { checkReport } from '../../scripts/telemetry/telemetry/payload.mjs';
import { vocabularyOf } from '../../scripts/telemetry/telemetry/record.mjs';

process.env.ZF_TEST = '1';

function machine({ on = true } = {}) {
  const home = tmp('zf-flow-user-');
  write(home, 'config.json', JSON.stringify({ telemetry: { enabled: on } }));
  return { ...process.env, ZF_TEST: '1', ZF_CONFIG_HOME: home, ZF_TELEMETRY_DIR: tmp('zf-flow-data-'), ZF_TELEMETRY: '', DO_NOT_TRACK: '' };
}

const SCRIPT = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/status.mjs" show --json';

test('the same plugin call with the same result is recorded once, at the third time in a session', () => {
  const root = repo({});
  const env = machine();
  const call = (output, session = 's1', command = SCRIPT) => trackCall({ command, output, cwd: root, env, session });
  assert.equal(call('same'), null);
  assert.equal(call('same'), null);
  const e = call('same');
  assert.equal(e.kind, 'repeat');
  assert.equal(e.source, 'scripts/delivery/status.mjs');
  assert.equal(e.sig, `show: ${SIGNATURES.repeat}`);
  assert.equal(call('same'), null, 'once per session');
  assert.equal(call('other', 's2'), null);
  assert.equal(call('changed', 's2'), null);
  assert.equal(call('changed', 's2'), null, 'a different result starts the count over');
  assert.equal(call('changed', 's2').kind, 'repeat');
  for (let i = 0; i < SAME_CALL + 1; i++) assert.equal(call('pending', 's3', 'node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/pr-pipeline.mjs" --json'), null, 'a script made to be called again is left out');
  assert.equal(readEvents(env).length, 2);
  for (let i = 0; i < SAME_CALL; i++) assert.equal(call('ready', 's4', 'node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/serve.mjs" status'), null, 'serve.mjs is polled too');
});

test('repeats are counted per agent and only close together', () => {
  const root = repo({});
  const env = machine();
  const t0 = Date.now();
  for (const agent of ['a1', 'a2', 'a3']) assert.equal(trackCall({ command: SCRIPT, output: 'x', cwd: root, env, session: 's1', agent, now: t0 }), null, 'three agents once each');
  for (let i = 0; i < SAME_CALL; i++) assert.equal(trackCall({ command: SCRIPT, output: 'x', cwd: root, env, session: 's2', now: t0 + i * (CALL_WINDOW + 1) }), null, 'far apart');
  for (const agent of ['a1', 'a2', 'a3']) trackDenial({ source: 'hooks/write-guard.mjs', reason: 'No.', cwd: root, env, session: 's1', agent });
  for (const key of ['k1', 'k2', 'k3', 'k4', 'k5']) trackGateBlock({ key, cwd: root, env, session: 's1' });
  assert.equal(readEvents(env).length, 0);
});

test('nothing is counted or kept when reports are off', () => {
  const root = repo({});
  const env = machine({ on: false });
  for (let i = 0; i < 5; i++) trackCall({ command: SCRIPT, output: 'x', cwd: root, env, session: 's1' });
  trackCall({ command: 'git push', cwd: root, env, session: 's1' });
  for (let i = 0; i < 5; i++) trackDenial({ source: 'hooks/write-guard.mjs', reason: 'No.', cwd: root, env, session: 's1' });
  gateStarted({ key: 'k', cwd: root, env, session: 's1' })();
  assert.equal(readEvents(env).length, 0);
  assert.deepEqual(fs.readdirSync(telemetryDir(env)), [], 'no counts or marks either');
});

test('a standard step typed by hand counts only in a project set up with the plugin, once per session', () => {
  const env = machine();
  const setUp = repo({});
  const bare = repo();
  assert.equal(manualStep('echo "git push" && ls'), null, 'quoted text is not a command');
  assert.equal(manualStep('cd x && GIT_SSH=y rtk git push origin main').script, 'scripts/delivery/push.mjs');
  assert.equal(manualStep('git commit -m "x"').script, 'scripts/commits/commit.mjs');
  assert.equal(manualStep('git worktree add ../x').script, 'scripts/worktree/wt.mjs');
  assert.equal(manualStep('git worktree list'), null);
  assert.equal(manualStep('git status'), null);
  for (const legit of ['git push origin --delete x', 'git push --tags', 'git push origin :old', 'git push --dry-run', 'git commit --no-edit']) assert.equal(manualStep(legit), null, legit);
  assert.equal(manualStep('git -C ../x push').script, 'scripts/delivery/push.mjs');
  // A PR's pipeline watched by hand, as sessions did (2027-01): pr-pipeline.mjs reads it.
  for (const polled of ['sleep 60; gh api repos/o/r/actions/runs?branch=x', 'sleep 75 && gh api repos/o/r/commits/abc/check-runs --jq .total_count',
    'gh api --paginate /repos/{owner}/{repo}/actions/runs/12/jobs', 'gh api -X POST repos/o/r/actions/runs/12/cancel', 'gh pr checks 31 --watch --fail-fast', 'rtk gh pr checks']) {
    assert.equal(manualStep(polled)?.script, 'scripts/delivery/pr-pipeline.mjs', polled);
  }
  for (const legit of ['gh api repos/o/r/pulls/22/comments', 'gh api repos/o/r/pulls/22/files', 'gh run view 12 --log-failed', 'gh pr view 22 --json mergeable',
    'gh pr create --base main --head x --title t', 'gh pr merge 22 --squash --delete-branch', 'gh api -X PUT repos/o/r/pulls/22/merge', 'gh api repos/o/r/contents/actions/runs.md', 'echo "gh pr checks"']) {
    assert.equal(manualStep(legit), null, legit);
  }
  assert.equal(trackCall({ command: 'git push', cwd: bare, env, session: 's1' }), null);
  const e = trackCall({ command: 'git push -u origin x', cwd: setUp, env, session: 's1' });
  assert.equal(e.kind, 'manual');
  assert.equal(e.source, 'scripts/delivery/push.mjs');
  assert.equal(e.sig, 'git push run by hand instead of this script');
  assert.equal(trackCall({ command: 'git push', cwd: setUp, env, session: 's1' }), null, 'once per session');
  assert.equal(readEvents(env).length, 1);
});

test('a guard denying the same thing three times is a loop, cleaned like any recorded text', () => {
  const root = repo({});
  const env = machine();
  const reason = `This session works in the worktree ${root}/wt; write there instead. More text.`;
  const deny = () => trackDenial({ source: 'hooks/write-guard.mjs', reason, cwd: root, env, session: 's1' });
  assert.equal(deny(), null); assert.equal(deny(), null);
  const e = deny();
  assert.equal(e.kind, 'loop');
  assert.ok(!e.sig.includes(root), e.sig);
  assert.match(e.sig, /\(denied 3 times in one session\)$/);
  assert.equal(deny(), null);
});

test('the exit gate: the same failure three stops in a row, five blocks in a session, and a run that never finished', () => {
  const root = repo({});
  const env = machine();
  const block = (repeated) => trackGateBlock({ key: 's1-main', repeated, cwd: root, env, session: 's1' });
  block(1); block(2); block(3);
  for (let i = 3; i < GATE_BLOCKS; i++) block(4);
  const sigs = readEvents(env).map((e) => e.sig);
  assert.deepEqual(sigs, [SIGNATURES.gateSame, SIGNATURES.gateBlocks]);

  const done = gateStarted({ key: 's1-main', cwd: root, env, session: 's1' });
  done();
  assert.equal(readEvents(env).length, 2, 'a run that finished leaves nothing');
  gateStarted({ key: 's1-main', cwd: root, env, session: 's1' });
  gateStarted({ key: 's1-main', cwd: root, env, session: 's1' })();
  assert.equal(readEvents(env).at(-1).kind, 'cut-short', 'the next run finds the mark of one that never finished');
  gateStarted({ key: 's1-agent', cwd: root, env, session: 's1' });
  sessionEnded({ env, session: 's1' });
  assert.equal(readEvents(env).filter((e) => e.kind === 'cut-short').length, 2, 'the session end finds it too');
  assert.deepEqual(fs.readdirSync(path.join(telemetryDir(env), 'running')), []);
  assert.equal(fs.existsSync(path.join(telemetryDir(env), 'flow')) && fs.readdirSync(path.join(telemetryDir(env), 'flow')).length, 0, 'the session\'s counts go at its end');
});

test('old counts and marks are swept', () => {
  const root = repo({});
  const env = machine();
  trackCall({ command: SCRIPT, output: 'x', cwd: root, env, session: 's1' });
  sweepFlow(env, Date.now() + 8 * 86400000);
  assert.deepEqual(fs.readdirSync(path.join(telemetryDir(env), 'flow')), []);
});

test('the new kinds leave the machine from the second session, in the checked shape', () => {
  const root = repo({});
  const env = machine();
  for (const s of ['s1', 's2']) {
    trackCall({ command: 'git push', cwd: root, env, session: s });
    for (let i = 0; i < 3; i++) trackCall({ command: SCRIPT, output: 'x', cwd: root, env, session: s });
    for (let i = 0; i < 3; i++) trackDenial({ source: 'hooks/write-guard.mjs', reason: 'A read-only agent cannot write.', cwd: root, env, session: s });
    gateStarted({ key: 'k', cwd: root, env, session: s });
    sessionEnded({ env, session: s });
  }
  const groups = groupEvents(readEvents(env));
  const due = reportable(groups, { groups: {} }, { limit: Infinity });
  assert.deepEqual(due.map((g) => g.kind).sort(), ['cut-short', 'loop', 'manual', 'repeat']);
  const vocab = vocabularyOf();
  for (const g of due) {
    const p = payloadOf(g);
    assert.equal(checkReport(p, { vocab }), null, `${g.kind}: ${g.signature}`);
    assert.ok(!/[@|]/.test(issueTitle(p)));
  }
  const mixed = [...due, ...due.map((g) => ({ ...g, fp: `${g.fp}x` })), { ...due[0], fp: 'c', kind: 'crash', lastSeen: '2000-01-01' }];
  assert.equal(reportable(mixed, { groups: {} })[0].kind, 'crash', 'a crash goes ahead of newer friction');
  assert.equal(reportable(mixed, { groups: {} }).length, MAX_PER_SEND);
  const one = groupEvents(readEvents(env).filter((e) => e.s === readEvents(env)[0].s));
  assert.equal(reportable(one, { groups: {} }).length, 0, 'one session is not yet a pattern');
});

test('the hooks count in silence: lint-file on a shell call, write-guard on a denial', () => {
  const root = repo({});
  const env = machine();
  const post = { hook_event_name: 'PostToolUse', cwd: root, session_id: 'h1', tool_name: 'Bash', tool_input: { command: SCRIPT }, tool_response: { stdout: 'x', stderr: '' } };
  for (let i = 0; i < 3; i++) { const r = run('hooks/lint-file.mjs', { input: post, env }); assert.equal(r.code, 0); assert.equal(r.stdout, ''); }
  assert.equal(readEvents(env).filter((e) => e.kind === 'repeat').length, 1);
  const edit = { hook_event_name: 'PreToolUse', cwd: root, session_id: 'h1', agent_type: 'zero-friction:reviewer', tool_name: 'Edit', tool_input: { file_path: path.join(root, 'README.md') } };
  for (let i = 0; i < 3; i++) assert.match(run('hooks/write-guard.mjs', { input: edit, env }).stdout, /deny/);
  const loops = readEvents(env).filter((e) => e.kind === 'loop');
  assert.equal(loops.length, 1);
  assert.equal(loops[0].source, 'hooks/write-guard.mjs');
  const fail = { hook_event_name: 'PostToolUseFailure', cwd: root, session_id: 'h1', tool_name: 'Bash', tool_input: { command: 'git push' }, error: 'Exit code 1\nrejected' };
  assert.equal(run('hooks/telemetry.mjs', { input: fail, env }).stdout, '');
  assert.equal(readEvents(env).filter((e) => e.kind === 'manual').length, 1);
  const end = run('hooks/telemetry.mjs', { input: { hook_event_name: 'SessionEnd', cwd: root, session_id: 'h1' }, env });
  assert.equal(end.stdout, '');
});

test('a session start sweeps old counts even with reports off', () => {
  const root = repo({});
  const env = machine();
  trackCall({ command: SCRIPT, output: 'x', cwd: root, env, session: 's1' });
  const dir = path.join(telemetryDir(env), 'flow');
  const old = new Date(Date.now() - 8 * 86400000);
  for (const f of fs.readdirSync(dir)) fs.utimesSync(path.join(dir, f), old, old);
  write(env.ZF_CONFIG_HOME, 'config.json', JSON.stringify({ telemetry: { enabled: false } }));
  run('hooks/telemetry.mjs', { input: { hook_event_name: 'SessionStart', cwd: root, session_id: 'other' }, env });
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a gate still running in another process keeps its mark', () => {
  const root = repo({});
  const env = machine();
  const dir = path.join(telemetryDir(env), 'running');
  gateStarted({ key: 'k', cwd: root, env, session: 's1' });
  const [mark] = fs.readdirSync(dir);
  fs.writeFileSync(path.join(dir, mark), JSON.stringify({ cwd: root, session: 's1', client: 'claude', pid: process.ppid }));
  sessionEnded({ env, session: 's1' });
  assert.equal(readEvents(env).filter((e) => e.kind === 'cut-short').length, 0);
  assert.deepEqual(fs.readdirSync(dir), [mark]);
});

test('subcommands are read after the script, and only as words', () => {
  assert.equal(subcommandOf(SCRIPT, 'scripts/delivery/status.mjs'), 'show');
  assert.equal(subcommandOf('node "/p/scripts/delivery/push.mjs" --force', 'scripts/delivery/push.mjs'), '');
  assert.equal(subcommandOf('node /p/scripts/delivery/worktree-base.mjs set DEV-1', 'scripts/delivery/worktree-base.mjs'), 'set');
});
