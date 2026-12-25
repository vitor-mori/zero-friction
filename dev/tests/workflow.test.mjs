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

async function runWorkflow(args, responder) {
  const calls = []; const phases = []; const logs = []; const prepared = []; const reviewed = [];
  const body = SRC.replace(/^export const meta/m, 'const meta');
  const ctx = vm.createContext({
    args,
    // The delivery branch is prepared before the first block; tests that do not care get ok.
    agent: async (prompt, opts) => {
      if (opts?.label === 'prepare delivery branch') { prepared.push(prompt); return { ok: true }; }
      if (opts?.label === 'record review') { reviewed.push(prompt); return { ok: true }; }
      calls.push({ prompt, label: opts?.label, schema: opts?.schema, opts: opts || {} }); return responder(opts?.label || '', prompt, calls);
    },
    phase: (t) => phases.push(t),
    log: (m) => logs.push(m),
    Promise, JSON, Error, Set, Object, Array, String,
  });
  const result = await vm.runInContext(`(async () => {\n${body}\n})()`, ctx);
  return { result: JSON.parse(JSON.stringify(result)), calls, phases, logs, prepared, reviewed };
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
  const { result, calls } = await runWorkflow({ ...base, mode: 'staged', deliveryDir: '/w/DEV-1006/.zero-friction/deliveries/DLV-9' }, (label) => {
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
  assert.match(stage, /\/w\/DEV-1006\)/);
  assert.match(stage, /Do not commit, push or open a PR/);
});

