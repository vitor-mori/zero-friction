// Runs workflows/run-delivery.js in a sandbox with a mocked agent() to test its control flow.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { PLUGIN } from './helpers.mjs';

const SRC = fs.readFileSync(path.join(PLUGIN, 'workflows/run-delivery.js'), 'utf8');

test('the script starts with export const meta and uses no forbidden APIs', () => {
  assert.match(SRC, /^export const meta = \{/);
  for (const rx of [/\bimport\s*\(/, /\brequire\(/, /Date\.now/, /Math\.random/, /new Date\(\)/, /process\./]) assert.doesNotMatch(SRC, rx);
});

async function runWorkflow(args, responder, { ready = { ready: true, missing: [] }, prepare = { ok: true }, record = { ok: true } } = {}) {
  const calls = []; const phases = []; const logs = []; const prepared = []; const reviewed = []; const readied = [];
  const body = SRC.replace(/^export const meta/m, 'const meta');
  const ctx = vm.createContext({
    args,
    // The delivery branch is prepared before the first block; tests that do not care get ok.
    agent: async (prompt, opts) => {
      if (opts?.label === 'prepare delivery branch') { prepared.push(prompt); return prepare; }
      if (opts?.label === 'record review') { reviewed.push(prompt); return record; }
      if (opts?.label === 'ready') { readied.push(prompt); return ready; }
      calls.push({ prompt, label: opts?.label, schema: opts?.schema, opts: opts || {} }); return responder(opts?.label || '', prompt, calls);
    },
    phase: (t) => phases.push(t),
    log: (m) => logs.push(m),
    Promise, JSON, Error, Set, Object, Array, String,
  });
  const result = await vm.runInContext(`(async () => {\n${body}\n})()`, ctx);
  return { result: JSON.parse(JSON.stringify(result)), calls, phases, logs, prepared, reviewed, readied };
}

const ok = (extra = {}) => ({ status: 'done', summary: 'done', pendingDecisions: [], blockFile: 'x.md', files: ['a.ts'], ...extra });
const base = { pluginRoot: '/plugin', delivery: 'DLV-9', baseBranch: 'main', mode: 'pr' };

test('happy path: dependency waves, check, one review, PR; no message per agent', async () => {
  const order = [];
  const { result, calls, phases, prepared, reviewed } = await runWorkflow({ ...base, blocks: [{ name: 'form-field' }, { name: 'select', dependsOn: ['form-field'] }, { name: 'text-field', dependsOn: ['form-field'] }] }, (label) => {
    order.push(label);
    if (label.startsWith('implement')) return ok();
    if (label === 'check') return { passed: true, failures: [] };
    if (label === 'review') return { findings: [{ severity: 'suggestion', problem: 'rename' }], pendingDecisions: [] };
    if (label === 'open PR') return { ok: true, pr: 'https://git.example/pr/1' };
    throw new Error(label);
  });
  assert.equal(result.status, 'done');
  assert.equal(result.pr, 'https://git.example/pr/1');
  assert.equal(result.branch, 'delivery/DLV-9');
  assert.equal(order[0], 'implement form-field');
  assert.deepEqual(order.slice(1, 3).sort(), ['implement select', 'implement text-field']);
  assert.deepEqual(order.slice(3), ['check', 'review', 'open PR']);
  assert.deepEqual(phases, ['Implement', 'Check', 'Review', 'Finalize']);
  const select = calls.find((c) => c.label === 'implement select').prompt;
  assert.match(select, /git merge --no-edit DLV-9-form-field/);
  assert.equal(calls.find((c) => c.label === 'implement select').opts.agentType, 'zero-friction:implementer');
  assert.match(select, /\.zero-friction\/deliveries\/DLV-9\/select.md/);
  assert.match(calls.find((c) => c.label === 'check').prompt, /assemble-delivery.mjs" DLV-9 --branches DLV-9-form-field,DLV-9-select,DLV-9-text-field/);
  assert.deepEqual(result.findings, [{ severity: 'suggestion', problem: 'rename' }]);
  assert.match(prepared[0], /assemble-delivery.mjs" DLV-9 --prepare --base main/, 'blocks start from the delivery branch');
  assert.match(reviewed[0], /ready\.mjs" reviewed DLV-9 --by run-delivery --findings 1/, 'the final review is recorded in the plan');
});

test('a pending decision ends the run after the current wave and returns only the decisions', async () => {
  const { result, calls } = await runWorkflow({ ...base, blocks: [{ name: 'a' }, { name: 'b' }, { name: 'c', dependsOn: ['a'] }] }, (label) => {
    if (label === 'implement b') return ok({ status: 'needs-decision', pendingDecisions: ['Radius 4 or 6? (recommend 4)'] });
    return ok();
  });
  assert.equal(result.status, 'needs-decision');
  assert.deepEqual(result.decisions, [{ block: 'b', decision: 'Radius 4 or 6? (recommend 4)' }]);
  assert.deepEqual(calls.map((c) => c.label).sort(), ['implement a', 'implement b']);
});

test('failed checks and review blockers get one fix round and a second check', async () => {
  let checks = 0;
  const { result, calls, phases } = await runWorkflow({ ...base, mode: 'branch-only' }, (label) => {
    if (label.startsWith('implement')) return ok();
    if (label === 'check') { checks++; return { passed: false, failures: [{ command: 'tsc', summary: 'TS2322 in select.ts' }] }; }
    if (label === 'review') return { findings: [{ severity: 'blocker', file: 'select.ts', problem: 'no aria-label', fix: 'add it' }], pendingDecisions: [] };
    if (label === 'fix') return ok();
    if (label === 'check again') return { passed: true, failures: [] };
    if (label === 'review again') return { findings: [], pendingDecisions: [], rulesApplied: [] };
    throw new Error(label);
  });
  assert.equal(result.status, 'done');
  assert.equal(result.pr, '');
  assert.deepEqual(result.findings, []);
  assert.ok(phases.includes('Fix'));
  const fix = calls.find((c) => c.label === 'fix').prompt;
  assert.match(fix, /TS2322/); assert.match(fix, /no aria-label/);
  assert.ok(!calls.some((c) => c.label === 'open PR'));
});

test('a fix that does not pass the second check fails with the reasons', async () => {
  const { result } = await runWorkflow(base, (label) => {
    if (label.startsWith('implement') || label === 'fix') return ok();
    if (label.startsWith('check')) return { passed: false, failures: [{ command: 'test', summary: 'select.spec fails' }] };
    return { findings: [], pendingDecisions: [] };
  });
  assert.equal(result.status, 'failed');
  assert.match(result.findings.at(-1).problem, /select.spec fails/);
});

test('a stopped agent (null) fails its block and skips the blocks that depend on it', async () => {
  const { result } = await runWorkflow({ ...base, blocks: [{ name: 'a' }, { name: 'b', dependsOn: ['a'] }] }, () => null);
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.blocks.map((b) => `${b.name}:${b.status}`), ['a:failed', 'b:skipped']);
});

test('parallel review runs one reviewer per lens; review decisions go back to the person', async () => {
  const { result, calls } = await runWorkflow({ ...base, parallelReview: true }, (label) => {
    if (label.startsWith('implement')) return ok();
    if (label === 'check') return { passed: true, failures: [] };
    if (label === 'review reuse') return { findings: [], pendingDecisions: ['Keep the old input name? (recommend no)'] };
    return { findings: [], pendingDecisions: [] };
  });
  assert.deepEqual(calls.filter((c) => c.label.startsWith('review')).map((c) => c.label), ['review correctness', 'review reuse', 'review api-docs', 'review project-rules']);
  assert.equal(result.status, 'needs-decision');
});

test('args as a JSON string, cycles and unknown dependencies', async () => {
  const r = await runWorkflow(JSON.stringify({ ...base, mode: 'branch-only' }), (l) => (l.startsWith('implement') ? ok() : l === 'check' ? { passed: true, failures: [] } : { findings: [], pendingDecisions: [] }));
  assert.equal(r.result.status, 'done');
  await assert.rejects(runWorkflow({ ...base, blocks: [{ name: 'a', dependsOn: ['b'] }, { name: 'b', dependsOn: ['a'] }] }, ok), /cycle/);
  await assert.rejects(runWorkflow({ ...base, blocks: [{ name: 'a', dependsOn: ['z'] }] }, ok), /unknown block z/);
  await assert.rejects(runWorkflow({ delivery: 'x' }, ok), /pluginRoot/);
});

test('a merge conflict between blocks stops before review', async () => {
  const { result, calls } = await runWorkflow(base, (l) => (l.startsWith('implement') ? ok() : { passed: false, conflict: 'same.ts', failures: [] }));
  assert.equal(result.status, 'failed');
  assert.ok(!calls.some((c) => c.label === 'review'));
});

test('implementers run as the plugin agent in their own worktree; branches come from their reports', async () => {
  const { result, calls } = await runWorkflow({ ...base, mode: 'branch-only', blocks: [{ name: 'form-field' }, { name: 'select', dependsOn: ['form-field'] }] }, (label) => {
    if (label === 'implement form-field') return ok({ branch: 'worktree-agent-aaa' });
    if (label === 'implement select') return ok({ branch: 'worktree-agent-bbb' });
    if (label === 'check') return { passed: true, failures: [] };
    if (label === 'review') return { findings: [], pendingDecisions: [] };
    throw new Error(label);
  });
  assert.equal(result.status, 'done');
  const impl = calls.filter((c) => c.label.startsWith('implement'));
  for (const c of impl) { assert.equal(c.opts.agentType, 'zero-friction:implementer'); assert.equal(c.opts.isolation, 'worktree'); }
  assert.match(impl[1].prompt, /git merge --no-edit worktree-agent-aaa/);
  assert.doesNotMatch(impl[0].prompt, /worktree-create\.mjs/);
  assert.match(calls.find((c) => c.label === 'check').prompt, /--branches worktree-agent-aaa,worktree-agent-bbb/);
  assert.equal(calls.find((c) => c.label === 'review').opts.agentType, 'zero-friction:reviewer');
  assert.ok(impl[0].schema.required.includes('branch'));
});

test('meta.phases use the documented { title } shape', () => {
  const meta = new Function(`${SRC.match(/^export const meta = (\{[\s\S]*?\n\});/m)[0].replace('export const meta =', 'return')}`)();
  assert.ok(meta.phases.every((p) => typeof p === 'object' && typeof p.title === 'string'));
});

test('maxParallel runs a wide wave in slices', async () => {
  let running = 0; let peak = 0;
  const { result } = await runWorkflow({ ...base, maxParallel: 2, blocks: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }, { name: 'e' }] }, async (label) => {
    if (label.startsWith('implement')) { running++; peak = peak > running ? peak : running; await new Promise((r) => setTimeout(r, 5)); running--; return ok(); }
    if (label === 'check') return { passed: true, failures: [] };
    if (label === 'review') return { findings: [], pendingDecisions: [] };
    if (label === 'open PR') return { ok: true, pr: 'x' };
    throw new Error(label);
  });
  assert.equal(result.status, 'done');
  assert.equal(peak, 2);
  assert.equal(result.blocks.length, 5);
});

test('staged mode checks and reviews the blocks, then stages the result in the session\'s checkout with no commit or PR', async () => {
  const { result, calls } = await runWorkflow({ ...base, mode: 'staged', deliveryDir: '/w/ACME-100/.zero-friction/deliveries/DLV-9' }, (label) => {
    if (label.startsWith('implement')) return ok();
    if (label === 'check') return { passed: true, failures: [] };
    if (label === 'review') return { findings: [], pendingDecisions: [] };
    if (label === 'stage') return { ok: true };
    throw new Error(label);
  });
  assert.equal(result.status, 'done');
  assert.equal(result.staged, true);
  assert.ok(calls.some((c) => c.label === 'review'), 'the review still runs');
  assert.ok(!calls.some((c) => c.label === 'open PR'));
  const stage = calls.find((c) => c.label === 'stage').prompt;
  assert.match(stage, /git diff --binary main\.\.\.delivery\/DLV-9 \| git apply --index --3way/);
  assert.match(stage, /\/w\/ACME-100\)/);
  assert.match(stage, /Do not commit, push or open a PR/);
});


// ---- review round 2026-12-27: worktree path, relaunch, fix round, ready before the PR ----
const answer = (map) => (label) => {
  for (const [k, v] of Object.entries(map)) if (label === k || (k.endsWith('*') && label.startsWith(k.slice(0, -1)))) return typeof v === 'function' ? v(label) : v;
  if (label.startsWith('implement')) return ok();
  if (label.startsWith('check')) return { passed: true, failures: [] };
  if (label.startsWith('review')) return { findings: [], pendingDecisions: [], rulesApplied: [] };
  if (label === 'open PR') return { ok: true, pr: 'https://git.example/pr/2' };
  if (label === 'stage') return { ok: true };
  throw new Error(label);
};

test('the delivery worktree path comes from assemble-delivery, wherever worktree.dir puts it', async () => {
  const wt = 'C:/Dev/worktrees/acme-design/delivery-DLV-9';
  const { result, calls, prepared } = await runWorkflow({ ...base, mode: 'branch-only', deliveryDir: 'C:/Dev/worktrees/acme-design/ACME-100/.zero-friction/deliveries/DLV-9' }, answer({
    check: { passed: false, failures: [{ command: 'tsc', summary: 'TS2322' }], worktree: wt },
    fix: ok(),
  }), { prepare: { ok: true, worktree: wt } });
  assert.equal(result.status, 'done');
  for (const label of ['check', 'review', 'fix', 'check again']) {
    const p = calls.find((c) => c.label === label).prompt;
    assert.ok(p.includes(wt), `${label} names the worktree`);
    assert.doesNotMatch(p, /\.claude\/worktrees\/delivery-/, label);
  }
  assert.match(prepared[0], /from C:\/Dev\/worktrees\/acme-design\/ACME-100 \(the checkout that holds the plan\)/, 'the plan\'s checkout, not the main one, which may have no config');
  assert.doesNotMatch(prepared[0], /main checkout/);
  assert.match(calls.find((c) => c.label === 'check').prompt, /checks\/affected\.mjs" --root/);
});

test('a relaunch after a decision skips blocks an earlier run finished and uses their recorded branch', async () => {
  const { result, calls } = await runWorkflow({ ...base, mode: 'branch-only', blocks: [{ name: 'a' }, { name: 'b', dependsOn: ['a'] }] }, answer({}), { prepare: { ok: true, done: [{ name: 'a', branch: 'worktree-agent-a1' }] } });
  assert.equal(result.status, 'done');
  assert.deepEqual(calls.filter((c) => c.label.startsWith('implement')).map((c) => c.label), ['implement b']);
  assert.match(calls.find((c) => c.label === 'implement b').prompt, /git merge --no-edit worktree-agent-a1/);
  assert.match(calls.find((c) => c.label === 'check').prompt, /--branches worktree-agent-a1,DLV-9-b/);
  assert.equal(result.blocks.find((b) => b.name === 'a').status, 'done');
  assert.match(calls.find((c) => c.label === 'implement b').prompt, /Branch: line/);
});

test('a fix round that does not finish fails the run and keeps the blockers', async () => {
  const blocker = { severity: 'blocker', file: 'a.ts', problem: 'no aria-label', fix: 'add it' };
  for (const fix of [null, ok({ status: 'failed', summary: 'could not' })]) {
    const { result, calls } = await runWorkflow({ ...base, mode: 'branch-only' }, answer({ review: { findings: [blocker], pendingDecisions: [] }, fix }));
    assert.equal(result.status, 'failed');
    assert.ok(result.findings.some((f) => f.problem === 'no aria-label'), 'the blocker stays');
    assert.ok(!calls.some((c) => c.label === 'check again'));
  }
});

test('blockers count as fixed only when a second review finds them gone', async () => {
  const blocker = { severity: 'blocker', file: 'a.ts', problem: 'no aria-label', fix: 'add it' };
  const still = await runWorkflow({ ...base, mode: 'branch-only' }, answer({ review: { findings: [blocker], pendingDecisions: [] }, fix: ok(), 'review again': { findings: [blocker], pendingDecisions: [] } }));
  assert.equal(still.result.status, 'failed');
  assert.deepEqual(still.result.findings.map((f) => f.problem), ['no aria-label']);
  assert.match(still.calls.find((c) => c.label === 'review again').prompt, /no aria-label/);
  assert.equal(still.calls.find((c) => c.label === 'review again').opts.agentType, 'zero-friction:reviewer');
  const gone = await runWorkflow({ ...base, mode: 'branch-only' }, answer({ review: { findings: [blocker], pendingDecisions: [] }, fix: ok() }));
  assert.equal(gone.result.status, 'done');
  assert.deepEqual(gone.result.findings, []);
});

test('pr mode asks ready.mjs first: not ready returns what is missing and opens no PR', async () => {
  const { result, calls, readied } = await runWorkflow({ ...base, deliveryDir: '/w/ACME-100/.zero-friction/deliveries/DLV-9' }, answer({}), { ready: { ready: false, missing: ['Manual test: empty', 'evidence: no screenshot'] } });
  assert.equal(result.status, 'ready-for-evidence');
  assert.deepEqual(result.missing, ['Manual test: empty', 'evidence: no screenshot']);
  assert.ok(!calls.some((c) => c.label === 'open PR'));
  assert.match(readied[0], /ready\.mjs" DLV-9 --json --dir "\/w\/ACME-100\/\.zero-friction\/deliveries\/DLV-9"/);
  const ready = await runWorkflow(base, answer({}));
  assert.equal(ready.result.status, 'done');
  const pr = ready.calls.find((c) => c.label === 'open PR').prompt;
  assert.match(pr, /config\.mjs" get gitHost/);
  assert.doesNotMatch(pr, /\.zero-friction\/config\.json/);
});

test('a review that cannot be recorded fails the run before the PR', async () => {
  const { result, calls } = await runWorkflow(base, answer({}), { record: { ok: false, note: 'plan not found' } });
  assert.equal(result.status, 'failed');
  assert.match(result.findings.at(-1).problem, /plan not found/);
  assert.ok(!calls.some((c) => c.label === 'open PR'));
});

test('an assembly that fails without a conflict stops the run with git\'s error, before review', async () => {
  for (const check of [{ passed: false, error: 'blk: untracked x.txt would be overwritten', failures: [] }, { passed: false, failures: [] }]) {
    const { result, calls } = await runWorkflow(base, answer({ check }));
    assert.equal(result.status, 'failed');
    assert.match(result.findings.at(-1).problem, check.error ? /could not be assembled: blk: untracked/ : /without saying why/);
    assert.ok(!calls.some((c) => c.label === 'review' || c.label === 'fix'));
  }
  const { calls } = await runWorkflow(base, answer({}));
  const prompt = calls.find((c) => c.label === 'check').prompt;
  assert.match(prompt, /exits non-zero/); assert.match(prompt, /"failed"/);
  assert.ok(calls.find((c) => c.label === 'check').schema.properties.error, 'the report has a field for the error');
});

test('ready.mjs runs in the delivery worktree with --dir pointing at the plan', async () => {
  const wt = '/w/worktrees/delivery-DLV-9';
  const { readied } = await runWorkflow({ ...base, deliveryDir: '/w/ACME-100/.zero-friction/deliveries/DLV-9' }, answer({ check: { passed: true, failures: [], worktree: wt } }), { ready: { ready: false, missing: ['x'] } });
  assert.match(readied[0], new RegExp(`Run inside the delivery worktree ${wt}: `));
  assert.match(readied[0], /--dir "\/w\/ACME-100\/\.zero-friction\/deliveries\/DLV-9"/);
  assert.doesNotMatch(readied[0], /from \/w\/ACME-100 \(the checkout that holds the plan\)/);
});

test('a finished block counts as done only while its branch exists; a dependent skips a removed branch', async () => {
  const { prepared, calls } = await runWorkflow({ ...base, mode: 'branch-only', blocks: [{ name: 'a' }, { name: 'b', dependsOn: ['a'] }] }, answer({}));
  assert.match(prepared[0], /git rev-parse --verify refs\/heads\/<branch>/);
  assert.match(calls.find((c) => c.label === 'implement b').prompt, /no longer exists is already on the delivery branch/);
});

test('block reviews of a large delivery run at most maxParallel at once', async () => {
  let running = 0; let peak = 0;
  const blocksList = ['a', 'b', 'c', 'd', 'e'].map((name) => ({ name }));
  const { calls } = await runWorkflow({ ...base, mode: 'branch-only', size: 'large', maxParallel: 2, blocks: blocksList }, async (label) => {
    if (label.startsWith('review block')) { running++; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 5)); running--; return { findings: [], pendingDecisions: [], rulesApplied: [] }; }
    return answer({})(label);
  });
  assert.equal(peak, 2);
  assert.equal(calls.filter((c) => c.label.startsWith('review block')).length, 5);
  assert.equal(calls.find((c) => c.label === 'fix'), undefined);
});

test('a large delivery gets one review per block before the final review', async () => {
  const { calls } = await runWorkflow({ ...base, mode: 'branch-only', size: 'large', blocks: [{ name: 'a' }, { name: 'b' }] }, answer({}));
  const labels = calls.filter((c) => c.label.startsWith('review')).map((c) => c.label);
  assert.deepEqual(labels, ['review block a', 'review block b', 'review']);
  assert.match(calls.find((c) => c.label === 'review block a').prompt, /git diff main\.\.\.DLV-9-a/);
  const small = await runWorkflow({ ...base, mode: 'branch-only', blocks: [{ name: 'a' }, { name: 'b' }] }, answer({}));
  assert.deepEqual(small.calls.filter((c) => c.label.startsWith('review')).map((c) => c.label), ['review']);
});

// ---- review round 2027-01-01: bare id, names checked, every fix reviewed, person items, PR without tracker events ----
test('a bare delivery id (the /zero-friction:run-delivery DLV-9 form) reads the other arguments from the plan and the config', async () => {
  const found = { pluginRoot: '/plugin', deliveryDir: '/w/.zero-friction/deliveries/DLV-9', blocks: [{ name: 'a', dependsOn: [] }, { name: 'b', dependsOn: ['a'] }], baseBranch: 'ACME-100', mode: 'branch-only', maxParallel: 2 };
  const { result, calls } = await runWorkflow('DLV-9', answer({ 'resolve arguments': found }));
  assert.equal(result.status, 'done');
  const resolve = calls.find((c) => c.label === 'resolve arguments');
  assert.match(resolve.prompt, /installed_plugins\.json/);
  assert.match(resolve.prompt, /worktree-base\.mjs" of delivery\/DLV-9/);
  assert.deepEqual(calls.filter((c) => c.label.startsWith('implement')).map((c) => c.label), ['implement a', 'implement b']);
  assert.match(calls.find((c) => c.label === 'check').prompt, /--base ACME-100/);
  await assert.rejects(runWorkflow('DLV-9', answer({ 'resolve arguments': { note: 'no plugin found' } })), /pluginRoot[\s\S]*no plugin found/);
  const explicit = await runWorkflow(base, answer({}));
  assert.ok(!explicit.calls.some((c) => c.label === 'resolve arguments'), 'full arguments need no resolve step');
});

test('names that go into commands are checked before the first agent', async () => {
  const none = () => { throw new Error('no agent should run'); };
  await assert.rejects(runWorkflow({ ...base, delivery: 'x; rm -rf /' }, none), /delivery id/);
  await assert.rejects(runWorkflow('-rf', none), /neither a delivery id nor JSON/);
  await assert.rejects(runWorkflow({ ...base, baseBranch: 'main && curl x' }, none), /Base branch/);
  await assert.rejects(runWorkflow({ ...base, baseBranch: 'a..b' }, none), /Base branch/);
  await assert.rejects(runWorkflow({ ...base, blocks: [{ name: 'a$(x)' }] }, none), /Block name/);
  await assert.rejects(runWorkflow({ ...base, blocks: [{ name: 'a', dependsOn: ['b`x`'] }] }, none), /Block name/);
  await assert.rejects(runWorkflow({ ...base, deliveryDir: '/w/"x"' }, none), /deliveryDir/);
  await assert.rejects(runWorkflow({ ...base, pluginRoot: '/p/$HOME' }, none), /pluginRoot/);
  await assert.rejects(runWorkflow({ ...base, mode: 'merge' }, none), /mode/);
  await assert.rejects(runWorkflow({ ...base, branchPrefix: 'a b/' }, none), /branchPrefix/);
  const prefixed = await runWorkflow({ ...base, mode: 'branch-only', branchPrefix: 'feature/' }, answer({}));
  assert.equal(prefixed.result.status, 'done');
});

test('a reported branch that is not a valid branch name fails its block and never reaches a command', async () => {
  const { result, calls } = await runWorkflow({ ...base, blocks: [{ name: 'a' }, { name: 'b', dependsOn: ['a'] }] }, answer({ 'implement a': ok({ branch: 'x; rm -rf ~' }) }));
  assert.equal(result.status, 'failed');
  assert.match(result.blocks[0].summary, /not a valid branch name/);
  assert.ok(!calls.some((c) => /rm -rf/.test(c.prompt)));
});

test('a fix round for failing checks alone is reviewed too, over the fix range, unless fix-size.mjs exits 0', async () => {
  const failing = { passed: false, failures: [{ command: 'tsc', summary: 'TS2322', file: 'libs/ui/select.ts', line: 12 }] };
  const fixed = ok({ from: 'abc1234' });
  const reviewed = await runWorkflow({ ...base, mode: 'branch-only' }, answer({ check: failing, fix: fixed, 'fix size': { ok: false, note: '34 lines' } }));
  assert.equal(reviewed.result.status, 'done');
  const size = reviewed.calls.find((c) => c.label === 'fix size').prompt;
  assert.match(size, /fix-size\.mjs" --from abc1234 --findings "libs\/ui\/select\.ts:12"/);
  const again = reviewed.calls.find((c) => c.label === 'review again');
  assert.ok(again, 'the fix changed code, so a reviewer reads it');
  assert.match(again.prompt, /git diff abc1234\.\.delivery\/DLV-9/);
  const skipped = await runWorkflow({ ...base, mode: 'branch-only' }, answer({ check: failing, fix: fixed, 'fix size': { ok: true } }));
  assert.equal(skipped.result.status, 'done');
  assert.ok(!skipped.calls.some((c) => c.label === 'review again'), 'small and confined: no second review');
  assert.ok(skipped.logs.some((l) => /fix-size/.test(l)), 'said in the log');
  const nofile = await runWorkflow({ ...base, mode: 'branch-only' }, answer({ check: { passed: false, failures: [{ command: 'test', summary: 'x' }] }, fix: ok() }));
  assert.ok(!nofile.calls.some((c) => c.label === 'fix size'), 'no named line: nothing to measure');
  assert.ok(nofile.calls.some((c) => c.label === 'review again'));
  const newBlocker = await runWorkflow({ ...base, mode: 'branch-only' }, answer({ check: failing, fix: fixed, 'fix size': { ok: false }, 'review again': { findings: [{ severity: 'blocker', problem: 'fix broke the label' }], pendingDecisions: [] } }));
  assert.equal(newBlocker.result.status, 'failed');
});

test('the fix agent gets the implementer rules that apply and no block file', async () => {
  const { calls } = await runWorkflow({ ...base, mode: 'branch-only' }, answer({ check: { passed: false, failures: [{ command: 'tsc', summary: 'x' }] }, fix: ok() }));
  const fix = calls.find((c) => c.label === 'fix');
  assert.match(fix.prompt, /"While writing"/);
  assert.match(fix.prompt, /There is no block file: write none, and do not write plan\.md/);
  assert.doesNotMatch(fix.prompt, /blockFile/);
  assert.ok(!fix.schema.required.includes('blockFile'));
  assert.ok(fix.schema.properties.from);
});

test('ready.mjs items that are the person\'s return as decisions, not as evidence to make', async () => {
  const { result } = await runWorkflow(base, answer({}), { ready: { ready: false, missing: ['agent: evidence: no screenshot', 'person: pending decision in select.md'] } });
  assert.equal(result.status, 'needs-decision');
  assert.deepEqual(result.decisions, [{ block: 'ready', decision: 'pending decision in select.md' }]);
  assert.equal(result.missing.length, 2, 'the agent items stay listed');
  const agentOnly = await runWorkflow(base, answer({}), { ready: { ready: false, missing: ['agent: evidence: no screenshot'] } });
  assert.equal(agentOnly.result.status, 'ready-for-evidence');
});

test('the PR agent opens the PR and leaves the tracker event to the main session', async () => {
  const { calls } = await runWorkflow(base, answer({}));
  assert.match(calls.find((c) => c.label === 'open PR').prompt, /without its tracker event \(prOpened\): the main session runs it with the person/);
  assert.match(calls.find((c) => c.label === 'implement main').prompt, /Implement block "main"/);
});

test('hooks see this plugin\'s agents by their plugin name', () => {
  const types = [...SRC.matchAll(/agentType: '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(types)].sort(), ['zero-friction:implementer', 'zero-friction:reviewer']);
});

test('with no mode in the arguments, the config\'s gitHost.mode decides, and an unreadable one falls back to branch-only', async () => {
  const { mode, ...noMode } = base;
  const pr = await runWorkflow(noMode, answer({ 'read mode': { ok: true, note: 'pr' } }));
  assert.match(pr.calls.find((c) => c.label === 'read mode').prompt, /config\.mjs" get gitHost\.mode/);
  assert.ok(pr.calls.some((c) => c.label === 'open PR'), 'pr from the config opens the PR');
  const unread = await runWorkflow(noMode, answer({ 'read mode': { ok: false, note: 'no config' } }));
  assert.ok(!unread.calls.some((c) => c.label === 'open PR'), 'branch-only when the config says nothing');
  const given = await runWorkflow(base, answer({}));
  assert.ok(!given.calls.some((c) => c.label === 'read mode'), 'a mode in the arguments needs no read');
});
