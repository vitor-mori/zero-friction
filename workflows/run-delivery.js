export const meta = {
  name: 'run-delivery',
  description: 'Implements a planned delivery outside the main session: one implementer per block in its own worktree, checks, review, one fix round, delivery branch and PR. Returns only the result or the decisions that need the person.',
  phases: [{ title: 'Implement' }, { title: 'Check' }, { title: 'Review' }, { title: 'Fix' }, { title: 'Finalize' }],
};

// args: { pluginRoot, delivery, deliveryDir (absolute folder of the plan), blocks: [{ name, dependsOn }], baseBranch, mode: 'pr' | 'branch-only' | 'staged', lenses, parallelReview, maxParallel, branchPrefix (worktree.branchPrefix) }
const input = typeof args === 'string' ? JSON.parse(args) : (args || {});
const { pluginRoot, delivery } = input;
if (!pluginRoot || !delivery) throw new Error('run-delivery needs args.pluginRoot and args.delivery');
const blocks = (input.blocks && input.blocks.length ? input.blocks : [{ name: 'main', dependsOn: [] }])
  .map((b) => ({ name: b.name, dependsOn: b.dependsOn || [] }));
const base = input.baseBranch || 'main';
const mode = input.mode || 'branch-only';
const MAX_PARALLEL = input.maxParallel >= 1 ? input.maxParallel | 0 : 4;
const LENSES = input.lenses && input.lenses.length ? input.lenses : ['correctness', 'reuse', 'api-docs', 'project-rules'];
const dir = `.zero-friction/deliveries/${delivery}`;
// The plan lives in the checkout the run started from (the main checkout or a linked worktree), not in the block's.
const planDir = input.deliveryDir || '';
const script = (p) => `node "${pluginRoot}/scripts/${p}"`;
// Each implementer runs with isolation: 'worktree' (the plugin's WorktreeCreate hook makes it), so Claude Code
// names the branch; the implementer reports it and later waves and the assembly use the reported name.
const branches = {};
const branchOf = (b) => branches[b] || `${input.branchPrefix || ''}${delivery}-${b}`;

// Dependency waves: a block runs after every block it depends on.
function waves(list) {
  const names = new Set(list.map((b) => b.name));
  for (const b of list) for (const d of b.dependsOn) if (!names.has(d)) throw new Error(`Block ${b.name} depends on unknown block ${d}`);
  const done = new Set(); const out = [];
  while (done.size < list.length) {
    const wave = list.filter((b) => !done.has(b.name) && b.dependsOn.every((d) => done.has(d)));
    if (!wave.length) throw new Error('Blocks have a dependency cycle');
    wave.forEach((b) => done.add(b.name));
    out.push(wave);
  }
  return out;
}

const BLOCK_REPORT = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['done', 'needs-decision', 'failed'] },
    summary: { type: 'string' },
    pendingDecisions: { type: 'array', items: { type: 'string' } },
    blockFile: { type: 'string' },
    branch: { type: 'string' },
    files: { type: 'array', items: { type: 'string' } },
    publicApiChanged: { type: 'boolean' },
  },
  required: ['status', 'summary', 'pendingDecisions', 'blockFile', 'branch'],
};
const STEP_REPORT = { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' } }, required: ['ok'] };
const FIX_REPORT = { ...BLOCK_REPORT, required: ['status', 'summary', 'pendingDecisions', 'blockFile'] };
const CHECK_REPORT = {
  type: 'object',
  properties: {
    passed: { type: 'boolean' },
    conflict: { type: 'string' },
    failures: { type: 'array', items: { type: 'object', properties: { command: { type: 'string' }, summary: { type: 'string' } }, required: ['command', 'summary'] } },
  },
  required: ['passed', 'failures'],
};
const REVIEW_REPORT = {
  type: 'object',
  properties: {
    findings: { type: 'array', items: { type: 'object', properties: { severity: { type: 'string', enum: ['blocker', 'suggestion'] }, file: { type: 'string' }, problem: { type: 'string' }, fix: { type: 'string' } }, required: ['severity', 'problem'] } },
    pendingDecisions: { type: 'array', items: { type: 'string' } },
    rulesApplied: { type: 'array', items: { type: 'string' } },
  },
  required: ['findings', 'pendingDecisions', 'rulesApplied'],
};
const FINAL_REPORT = {
  type: 'object',
  properties: { ok: { type: 'boolean' }, pr: { type: 'string' }, note: { type: 'string' } },
  required: ['ok'],
};

function implementPrompt(b) {
  const deps = b.dependsOn.length
    ? `Your block depends on ${b.dependsOn.join(', ')}. After creating the worktree, merge their branches into it first: ${b.dependsOn.map((d) => `git merge --no-edit ${branchOf(d)}`).join(' && ')}.`
    : '';
  return [
    `Implement block "${b.name}" of delivery ${delivery}. You already run in your own worktree. ${deps}`,
    planDir
      ? `The delivery folder is ${planDir} (the checkout this run started from): read plan.md and ${b.name}.md there. Write your block state to ${dir}/${b.name}.md inside your worktree.`
      : `The delivery folder ${dir}/ lives in the checkout this run started from, not in your worktree: ${script('delivery/status.mjs')} --json gives its absolute path in the "dir" field of ${delivery}. Read plan.md and ${b.name}.md there. Write your block state to ${dir}/${b.name}.md inside your worktree.`,
    'Before writing a new file, list the generators (reuse/list-generators.mjs) and run the one that creates that kind of file; answer the plan\'s "Reuse and generation" item for your block in the block file.',
    'Commit your changes on the worktree branch when the checks pass, with a message in the project\'s convention (skill writing-commit-messages; scripts/commits/commit-convention.mjs message and check).',
    'Return the JSON report: status, summary (2-3 sentences), pendingDecisions (each with your recommendation; empty when none), blockFile, branch (git branch --show-current), files, publicApiChanged.',
  ].join('\n');
}

const result = { status: 'done', delivery, blocks: [], decisions: [], findings: [], rulesApplied: [], branch: '', pr: '' };

// ---- Implement ----
phase('Implement');
const failedBlocks = new Set();
// The delivery branch exists before the first block and is the base new worktrees start from, so every block
// builds on it (work already on the delivery branch included), not on the remote's base branch. A block that
// depends on another merges that block's branch itself (implementPrompt).
const prepare = await agent([
  `Run ${script('delivery/assemble-delivery.mjs')} ${delivery} --prepare --base ${base} --json from the main checkout.`,
  'Do nothing else. Return the JSON: ok (true when it exited 0), note (its error line otherwise).',
].join('\n'), { schema: STEP_REPORT, label: 'prepare delivery branch' });
if (!prepare || !prepare.ok) log(`delivery branch not prepared (${(prepare && prepare.note) || 'no report'}); blocks start from the base branch`);
for (const wave of waves(blocks)) {
  const runnable = wave.filter((b) => !b.dependsOn.some((d) => failedBlocks.has(d)));
  for (const b of wave) if (!runnable.includes(b)) { failedBlocks.add(b.name); result.blocks.push({ name: b.name, status: 'skipped', summary: 'a block it depends on did not finish' }); }
  // At most maxParallel implementers at once (orchestration.maxParallel); a larger wave runs in slices.
  const reports = [];
  for (let i = 0; i < runnable.length; i += MAX_PARALLEL) {
    reports.push(...await Promise.all(runnable.slice(i, i + MAX_PARALLEL).map((b) => agent(implementPrompt(b), { schema: BLOCK_REPORT, label: `implement ${b.name}`, agentType: 'zero-friction:implementer', isolation: 'worktree' }))));
  }
  runnable.forEach((b, i) => {
    const r = reports[i] || { status: 'failed', summary: 'the agent stopped without a report', pendingDecisions: [] };
    if (r.branch) branches[b.name] = r.branch;
    result.blocks.push({ name: b.name, status: r.status, summary: r.summary, files: r.files || [], publicApiChanged: !!r.publicApiChanged });
    if (r.status !== 'done') failedBlocks.add(b.name);
    for (const d of r.pendingDecisions || []) result.decisions.push({ block: b.name, decision: d });
  });
  // Decisions end the phase: the main session asks the person and starts the workflow again.
  if (result.decisions.length) break;
}
if (result.decisions.length) {
  result.status = 'needs-decision';
  log(`${result.decisions.length} decision(s) need the person`);
  return result;
}
if (failedBlocks.size) {
  result.status = 'failed';
  return result;
}

// ---- Check ----
phase('Check');
const assembleCmd = `${script('delivery/assemble-delivery.mjs')} ${delivery} --branches ${blocks.map((b) => branchOf(b.name)).join(',')} --base ${base} --json`;
const checkPrompt = (again) => [
  `Run the end-of-delivery checks for delivery ${delivery}${again ? ' again, after the fix round' : ''}.`,
  again ? '' : `0. Copy the block states the implementers wrote in their worktrees: ${script('delivery/merge-block-states.mjs')} ${delivery}.`,
  again ? '' : `1. Assemble the delivery branch: ${assembleCmd}. If it reports a conflict, return passed=false with conflict set to the files and stop.`,
  `2. In the worktree .claude/worktrees/delivery-${delivery}, list the files changed against ${base}; for each one run ${script('config/config.mjs')} for <file> (from the main checkout) to get the commands of its project, then run each distinct affectedChecks command once with {files} replaced by that project's changed files, and each distinct affectedTests command the same way.`,
  `3. Run ${script('delivery/close-plan.mjs')} --check inside that worktree.`,
  'Do not fix anything. Return the JSON: passed, failures (command and a two-line summary of each failure).',
].filter(Boolean).join('\n');
let check = await agent(checkPrompt(false), { schema: CHECK_REPORT, label: 'check' });
if (!check) check = { passed: false, failures: [{ command: 'check', summary: 'the check agent stopped without a report' }] };
if (check.conflict) {
  result.status = 'failed';
  result.findings.push({ severity: 'blocker', problem: `merge conflict between blocks: ${check.conflict}` });
  return result;
}

// ---- Review ----
phase('Review');
const reviewPrompt = (lenses) => [
  'You are the zero-friction reviewer; you are read-only.',
  `Review branch delivery/${delivery} against ${base} (git diff ${base}...delivery/${delivery}) with these lenses: ${lenses.join(', ')}.`,
  `The plan is ${dir}/plan.md; the specs it lists say what is right.`,
  'For the project-rules lens, read the SKILL.md files that config.mjs for <file> lists in skillFiles for each touched file.',
  'Return the JSON: findings (severity blocker or suggestion, file, problem, fix), pendingDecisions (only what the person must decide) and rulesApplied (the skills you read).',
].join('\n');
const reviews = input.parallelReview
  ? await Promise.all(LENSES.map((l) => agent(reviewPrompt([l]), { schema: REVIEW_REPORT, label: `review ${l}`, agentType: 'zero-friction:reviewer' })))
  : [await agent(reviewPrompt(LENSES), { schema: REVIEW_REPORT, label: 'review', agentType: 'zero-friction:reviewer' })];
for (const r of reviews) {
  if (!r) continue;
  result.findings.push(...(r.findings || []));
  for (const x of r.rulesApplied || []) if (!result.rulesApplied.includes(x)) result.rulesApplied.push(x);
  for (const d of r.pendingDecisions || []) result.decisions.push({ block: 'review', decision: d });
}
if (result.decisions.length) {
  result.status = 'needs-decision';
  return result;
}

// ---- Fix (one round) ----
const blockers = result.findings.filter((f) => f.severity === 'blocker');
if (!check.passed || blockers.length) {
  phase('Fix');
  const fixed = await agent([
    `You are the zero-friction implementer fixing delivery ${delivery}. Read ${pluginRoot}/agents/implementer.md for the rules.`,
    `Work in the worktree .claude/worktrees/delivery-${delivery} (branch delivery/${delivery}) and commit there.`,
    check.passed ? '' : `Failing checks:\n${check.failures.map((f) => `- ${f.command}: ${f.summary}`).join('\n')}`,
    blockers.length ? `Review blockers:\n${blockers.map((f) => `- ${f.file || ''} ${f.problem} → ${f.fix || ''}`).join('\n')}` : '',
    'Fix only these. If a fix needs the person, return it as a pending decision.',
    'Return the JSON report: status, summary, pendingDecisions, blockFile (use plan.md), files.',
  ].filter(Boolean).join('\n'), { schema: FIX_REPORT, label: 'fix' });
  for (const d of (fixed && fixed.pendingDecisions) || []) result.decisions.push({ block: 'fix', decision: d });
  if (result.decisions.length) { result.status = 'needs-decision'; return result; }
  check = (await agent(checkPrompt(true), { schema: CHECK_REPORT, label: 'check again' })) || { passed: false, failures: [] };
  if (!check.passed) {
    result.status = 'failed';
    result.findings.push(...check.failures.map((f) => ({ severity: 'blocker', problem: `${f.command}: ${f.summary}` })));
    return result;
  }
  result.findings = result.findings.filter((f) => f.severity !== 'blocker');
}

// The final review is recorded in the plan, so ready.mjs and push.mjs know it ran (a delivery was once called ready
// with no review of the whole).
await agent([
  `Run: ${script('delivery/ready.mjs')} reviewed ${delivery} --by run-delivery --findings ${result.findings.length}${planDir ? ` --dir "${planDir}"` : ''}`,
  'Run it from the checkout that holds the plan. Change nothing else. Return the JSON: ok, note (one line when it failed).',
].join('\n'), { schema: STEP_REPORT, label: 'record review' });

// ---- Finalize ----
phase('Finalize');
result.branch = `delivery/${delivery}`;
if (mode === 'pr') {
  const fin = await agent([
    `Open the pull request for delivery ${delivery}. Follow step 3 of ${pluginRoot}/skills/delivering/SKILL.md and the reference for the git host in .zero-friction/config.json (gitHost).`,
    `Check out delivery/${delivery}, push it with node ${pluginRoot}/scripts/delivery/push.mjs (never git push directly; it runs the checks a branch must pass and the project's own push command), and open one PR into ${base} with a short summary from ${dir}/plan.md and the issue key when there is one.`,
    'Do not merge and do not watch the pipeline; the main session does that with the person.',
    'Return the JSON: ok, pr (the URL), note (one line when something failed).',
  ].join('\n'), { schema: FINAL_REPORT, label: 'open PR' });
  if (!fin || !fin.ok) { result.status = 'failed'; result.findings.push({ severity: 'blocker', problem: `could not open the PR: ${(fin && fin.note) || 'no report'}` }); return result; }
  result.pr = fin.pr || '';
} else if (mode === 'staged') {
  // The person asked for the work on the branch the session is on, staged, with no commit and no PR: the blocks
  // still ran isolated, checked and reviewed; only the result lands as staged changes for them to test.
  const fin = await agent([
    `Bring delivery ${delivery} into the checkout this session works in${planDir ? ` (${planDir.replace(/[\\/]\.zero-friction[\\/]deliveries[\\/][^\\/]+[\\/]?$/, '')})` : ''} as staged changes, with no commit and no PR: the person asked for the work on the current branch.`,
    `In that checkout run: git diff --binary ${base}...delivery/${delivery} | git apply --index --3way. On a conflict, stop and return ok=false with the files in note; do not resolve it.`,
    'Do not commit, push or open a PR. Return the JSON: ok, note (one line when something failed).',
  ].join('\n'), { schema: FINAL_REPORT, label: 'stage' });
  if (!fin || !fin.ok) { result.status = 'failed'; result.findings.push({ severity: 'blocker', problem: `could not stage the delivery: ${(fin && fin.note) || 'no report'}` }); return result; }
  result.staged = true;
}
log(`delivery ${delivery} ready on ${result.branch}${result.pr ? ` (${result.pr})` : ''}`);
return result;
