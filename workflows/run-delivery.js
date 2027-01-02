export const meta = {
  name: 'run-delivery',
  description: 'Implements a planned delivery outside the main session: one implementer per block in its own worktree, checks, review, one fix round, delivery branch and PR. Returns only the result or the decisions that need the person.',
  phases: [{ title: 'Implement' }, { title: 'Check' }, { title: 'Review' }, { title: 'Fix' }, { title: 'Finalize' }],
};

// args: { pluginRoot, delivery, deliveryDir (absolute folder of the plan), blocks: [{ name, dependsOn }], baseBranch, mode: 'pr' | 'branch-only' | 'staged', lenses, parallelReview, maxParallel, branchPrefix (worktree.branchPrefix), size ('large' adds one review per block before the final one) },
// that object as JSON, or a bare delivery id ("/zero-friction:run-delivery DLV-42"): then a first step reads the rest
// from the plan and the config, as handling-requests lists them.
// Every name that goes into a command is checked first: a delivery or block id, a branch, a folder.
const ID = /^[A-Za-z0-9][\w.-]*$/;
const isId = (s) => typeof s === 'string' && ID.test(s);
// git's branch-name rules over a character set that needs no quoting in a shell.
const isBranch = (s) => typeof s === 'string' && /^\w[\w./-]*$/.test(s) && !/\.\.|\/\/|\/\.|\.lock(\/|$)|[/.]$/.test(s);
const isPath = (s) => typeof s === 'string' && s.length > 0 && !/["`$\r\n]/.test(s);
const isSha = (s) => typeof s === 'string' && /^[0-9a-f]{7,40}$/.test(s);
const raw = typeof args === 'string' ? args.trim() : args;
const parse = (text) => { try { return JSON.parse(text); } catch { throw new Error(`run-delivery args are neither a delivery id nor JSON: ${JSON.stringify(text.slice(0, 80))}`); } };
let input = typeof raw === 'string' ? (isId(raw) ? { delivery: raw } : parse(raw)) : (raw || {});
if (!isId(input.delivery)) throw new Error(`run-delivery needs args.delivery, a delivery id (letters, digits, ".", "_", "-"), not ${JSON.stringify(input.delivery)}`);
const RESOLVE_REPORT = {
  type: 'object',
  properties: {
    pluginRoot: { type: 'string' }, deliveryDir: { type: 'string' }, baseBranch: { type: 'string' }, mode: { type: 'string' },
    maxParallel: { type: 'number' }, branchPrefix: { type: 'string' }, size: { type: 'string' }, note: { type: 'string' },
    blocks: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, dependsOn: { type: 'array', items: { type: 'string' } } }, required: ['name'] } },
  },
  required: ['pluginRoot'],
};
let resolved = false;
if (!input.pluginRoot) {
  resolved = true;
  const id = input.delivery;
  const found = await agent([
    `Find the arguments of the run-delivery workflow for delivery ${id}. Change nothing; only read and run what is named here, from the checkout this session works in.`,
    '1. pluginRoot: the zero-friction plugin folder, the one whose .claude-plugin/plugin.json has "name": "zero-friction". Take ZF_PLUGIN_ROOT or CLAUDE_PLUGIN_ROOT when one names such a folder; else read installed_plugins.json in CLAUDE_CODE_PLUGIN_CACHE_DIR (default ~/.claude/plugins) and take the installPath of the zero-friction@ record whose projectPath is this repository\'s main checkout, else the user-scope one, else the newest (the order .zero-friction/bin/zf.mjs uses).',
    `2. deliveryDir: the "dir" field of ${id} in node "<pluginRoot>/scripts/delivery/status.mjs" --json.`,
    '3. blocks: each "### <name>" under "## Blocks" in plan.md there, with dependsOn from its "Depends on:" line (none gives []).',
    `4. baseBranch: what node "<pluginRoot>/scripts/delivery/worktree-base.mjs" of delivery/${id} prints.`,
    '5. From node "<pluginRoot>/scripts/config/config.mjs" get <key>: mode from gitHost.mode, maxParallel from orchestration.maxParallel, branchPrefix from worktree.branchPrefix (leave it out when unset).',
    '6. size: "large" when the plan\'s State summary calls the delivery large, else "medium".',
    'Return the JSON with those fields; note (one line) for any you could not find.',
  ].join('\n'), { schema: RESOLVE_REPORT, label: 'resolve arguments' });
  input = { ...((found && typeof found === 'object') ? found : {}), ...input, pluginRoot: found && found.pluginRoot };
  if (!input.pluginRoot) throw new Error(`run-delivery could not find the plugin folder (pluginRoot): ${(found && found.note) || 'no report'}`);
}
const { pluginRoot, delivery } = input;
if (!isPath(pluginRoot)) throw new Error('run-delivery needs args.pluginRoot, an absolute folder without quotes, "$" or backticks');
if (input.deliveryDir && !isPath(input.deliveryDir)) throw new Error('args.deliveryDir has quotes, "$", backticks or a line break');
const blocks = (input.blocks && input.blocks.length ? input.blocks : [{ name: 'main', dependsOn: [] }])
  .map((b) => ({ name: b.name, dependsOn: b.dependsOn || [] }));
for (const b of blocks) for (const n of [b.name, ...b.dependsOn]) if (!isId(n)) throw new Error(`Block name ${JSON.stringify(n)} is not an id (letters, digits, ".", "_", "-")`);
const base = input.baseBranch || 'main';
if (!isBranch(base)) throw new Error(`Base branch ${JSON.stringify(base)} is not a valid branch name`);
if (input.branchPrefix && !isBranch(`${input.branchPrefix}x`)) throw new Error(`branchPrefix ${JSON.stringify(input.branchPrefix)} is not valid in a branch name`);
// Called with other arguments but no mode, the config's gitHost.mode decides (a project set to pr once got a
// delivery branch and no PR because the caller left mode out).
if (!input.mode && !resolved) {
  const where = input.deliveryDir ? `in ${input.deliveryDir.replace(/[\\/]\.zero-friction[\\/]deliveries[\\/][^\\/]+[\\/]?$/, '')}` : 'in the checkout this session works in';
  const read = await agent([
    `Run node "${pluginRoot}/scripts/config/config.mjs" get gitHost.mode ${where}. Change nothing.`,
    'Return the JSON: ok true, and note with the value it printed (pr, branch-only or staged), or ok false with why.',
  ].join('\n'), { schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' } }, required: ['ok'] }, label: 'read mode' });
  const value = read && read.ok && String(read.note || '').trim().replace(/^"|"$/g, '');
  if (['pr', 'branch-only', 'staged'].includes(value)) input = { ...input, mode: value };
}
const mode = input.mode || 'branch-only';
if (!['pr', 'branch-only', 'staged'].includes(mode)) throw new Error(`mode ${JSON.stringify(mode)} is not pr, branch-only or staged`);
const MAX_PARALLEL = input.maxParallel >= 1 ? input.maxParallel | 0 : 4;
const LENSES = (input.lenses && input.lenses.length ? input.lenses : ['correctness', 'reuse', 'api-docs', 'project-rules']).filter(isId);
const dir = `.zero-friction/deliveries/${delivery}`;
// The plan lives in the checkout the run started from (the main checkout or a linked worktree, such as an issue's
// own), not in the block's. Commands that read the plan or the config run there: the main checkout of a project whose
// default branch was never set up has no config (an issue branch such as ACME-100 carries it).
const planDir = input.deliveryDir || '';
const planCheckout = planDir ? planDir.replace(/[\\/]\.zero-friction[\\/]deliveries[\\/][^\\/]+[\\/]?$/, '') : '';
const fromPlan = planCheckout
  ? `from ${planCheckout} (the checkout that holds the plan)`
  : `from the checkout that holds the plan (${script('delivery/status.mjs')} --json gives its folder in the "dir" field of ${delivery})`;
function script(p) { return `node "${pluginRoot}/scripts/${p}"`; }
// Each implementer runs with isolation: 'worktree' (the plugin's WorktreeCreate hook makes it), so Claude Code
// names the branch; the implementer reports it and later waves and the assembly use the reported name.
const branches = {};
const branchOf = (b) => branches[b] || `${input.branchPrefix || ''}${delivery}-${b}`;
// The delivery worktree is wherever assemble-delivery made it (<worktree.dir>/delivery-<id>; worktree.dir can be a
// folder outside the repository, such as C:/Dev/worktrees/{repo}): its absolute path comes from that script's JSON.
let deliveryWt = '';
const wtText = () => (deliveryWt ? `the delivery worktree ${deliveryWt}` : 'the delivery worktree (the "worktree" field of assemble-delivery.mjs --json)');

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
const PREPARE_REPORT = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    note: { type: 'string' },
    worktree: { type: 'string' },
    done: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, branch: { type: 'string' } }, required: ['name', 'branch'] } },
  },
  required: ['ok'],
};
const FIX_REPORT = {
  type: 'object',
  properties: {
    status: BLOCK_REPORT.properties.status, summary: { type: 'string' }, pendingDecisions: BLOCK_REPORT.properties.pendingDecisions,
    from: { type: 'string' }, files: BLOCK_REPORT.properties.files,
  },
  required: ['status', 'summary', 'pendingDecisions'],
};
const CHECK_REPORT = {
  type: 'object',
  properties: {
    passed: { type: 'boolean' },
    conflict: { type: 'string' },
    error: { type: 'string' },
    worktree: { type: 'string' },
    failures: { type: 'array', items: { type: 'object', properties: { command: { type: 'string' }, summary: { type: 'string' }, file: { type: 'string' }, line: { type: 'number' } }, required: ['command', 'summary'] } },
  },
  required: ['passed', 'failures'],
};
const REVIEW_REPORT = {
  type: 'object',
  properties: {
    findings: { type: 'array', items: { type: 'object', properties: { severity: { type: 'string', enum: ['blocker', 'suggestion'] }, file: { type: 'string' }, line: { type: 'number' }, problem: { type: 'string' }, fix: { type: 'string' } }, required: ['severity', 'problem'] } },
    pendingDecisions: { type: 'array', items: { type: 'string' } },
    rulesApplied: { type: 'array', items: { type: 'string' } },
  },
  required: ['findings', 'pendingDecisions', 'rulesApplied'],
};
const READY_REPORT = { type: 'object', properties: { ready: { type: 'boolean' }, missing: { type: 'array', items: { type: 'string' } }, note: { type: 'string' } }, required: ['ready', 'missing'] };
const FINAL_REPORT = {
  type: 'object',
  properties: { ok: { type: 'boolean' }, pr: { type: 'string' }, note: { type: 'string' } },
  required: ['ok'],
};

function implementPrompt(b) {
  const deps = b.dependsOn.length
    ? `Your block depends on ${b.dependsOn.join(', ')}. First merge their branches into your worktree:${b.dependsOn.map((d) => `git merge --no-edit ${branchOf(d)}`).join(' && ')} (a branch that no longer exists is already on the delivery branch your worktree started from: skip it).`
    : '';
  return [
    `Implement block "${b.name}" of delivery ${delivery}. You already run in your own worktree. ${deps}`,
    planDir
      ? `The delivery folder is ${planDir} (the checkout this run started from): read plan.md and ${b.name}.md there. Write your block state to ${dir}/${b.name}.md inside your worktree.`
      : `The delivery folder ${dir}/ lives in the checkout this run started from, not in your worktree: ${script('delivery/status.mjs')} --json gives its absolute path in the "dir" field of ${delivery}. Read plan.md and ${b.name}.md there. Write your block state to ${dir}/${b.name}.md inside your worktree.`,
    `If that block file already says Status: done, change nothing and return its state, with branch taken from its Branch: line.`,
    'Before writing a new file, list the generators (reuse/list-generators.mjs) and run the one that creates that kind of file; answer the plan\'s "Reuse and generation" item for your block in the block file.',
    'Commit your changes on the worktree branch when the checks pass, with a message in the project\'s convention (skill writing-commit-messages; scripts/commits/commit-convention.mjs message and check). Write the branch (git branch --show-current) on the Branch: line of your block file.',
    'Return the JSON report: status, summary (2-3 sentences), pendingDecisions (each with your recommendation; empty when none), blockFile, branch (git branch --show-current), files, publicApiChanged.',
  ].join('\n');
}

const result = { status: 'done', delivery, blocks: [], decisions: [], findings: [], rulesApplied: [], branch: '', pr: '' };

// ---- Implement ----
phase('Implement');
const failedBlocks = new Set();
// The delivery branch exists before the first block and is the base new worktrees start from, so every block
// builds on it (work already on the delivery branch included), not on the remote's base branch. A block that
// depends on another merges that block's branch itself (implementPrompt). The same step reads which blocks an earlier
// run already finished (Status: done, with the Branch: they were committed on): a relaunch after a decision does not
// start those again in new, empty worktrees.
const prepare = await agent([
  `Run ${script('delivery/assemble-delivery.mjs')} ${delivery} --prepare --base ${base} --json ${fromPlan}.`,
  `Then read the block files (<block>.md) in ${planDir || `the delivery folder ${dir}/ of that checkout`}: for each one whose Status: line is done and whose Branch: line names a branch, give its block name and that branch, but only when \`git rev-parse --verify refs/heads/<branch>\` succeeds there (the session-start sweep removes a block branch whose commits are already on delivery/${delivery}; leave such a block out).`,
  'Do nothing else. Return the JSON: ok (true when the script exited 0), note (its error line otherwise), worktree (the "worktree" field of its JSON), done (the finished blocks; empty when none).',
].join('\n'), { schema: PREPARE_REPORT, label: 'prepare delivery branch' });
if (!prepare || !prepare.ok) log(`delivery branch not prepared (${(prepare && prepare.note) || 'no report'}); blocks start from the base branch`);
if (prepare && isPath(prepare.worktree)) deliveryWt = prepare.worktree;
const finished = new Set();
for (const d of (prepare && prepare.done) || []) {
  if (!d || !isBranch(d.branch) || !blocks.some((b) => b.name === d.name)) continue;
  branches[d.name] = d.branch;
  finished.add(d.name);
  result.blocks.push({ name: d.name, status: 'done', summary: `done in an earlier run, on ${d.branch}`, files: [], publicApiChanged: false });
}
for (const wave of waves(blocks)) {
  const todo = wave.filter((b) => !finished.has(b.name));
  const runnable = todo.filter((b) => !b.dependsOn.some((d) => failedBlocks.has(d)));
  for (const b of todo) if (!runnable.includes(b)) { failedBlocks.add(b.name); result.blocks.push({ name: b.name, status: 'skipped', summary: 'a block it depends on did not finish' }); }
  // At most maxParallel implementers at once (orchestration.maxParallel); a larger wave runs in slices.
  const reports = [];
  for (let i = 0; i < runnable.length; i += MAX_PARALLEL) {
    reports.push(...await Promise.all(runnable.slice(i, i + MAX_PARALLEL).map((b) => agent(implementPrompt(b), { schema: BLOCK_REPORT, label: `implement ${b.name}`, agentType: 'zero-friction:implementer', isolation: 'worktree' }))));
  }
  runnable.forEach((b, i) => {
    let r = reports[i] || { status: 'failed', summary: 'the agent stopped without a report', pendingDecisions: [] };
    // The reported branch goes into git commands of later waves and of the assembly.
    if (r.branch && !isBranch(r.branch)) r = { ...r, status: 'failed', summary: `reported branch ${JSON.stringify(r.branch)} is not a valid branch name` };
    if (r.branch && isBranch(r.branch)) branches[b.name] = r.branch;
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
  again ? '' : `0. Copy the block states the implementers wrote in their worktrees: ${script('delivery/merge-block-states.mjs')} ${delivery}, ${fromPlan}.`,
  again ? '' : `1. Assemble the delivery branch: ${assembleCmd}, ${fromPlan}. Its "worktree" field is the delivery worktree. If it exits non-zero, stop there and return passed=false: with a "conflict" in its JSON, conflict set to the branch and the files; with "failed" (a merge that failed without a conflict), error set to its branch and the first line of its error; with no JSON, error set to the first line it printed.`,
  `2. In ${wtText()}, run ${script('checks/affected.mjs')} --root "<that worktree>" --base ${base} --json: it lists each affected check and test command of the changed files' projects, with the files filled in ("run"). Run each "run" from that worktree.`,
  `3. Run ${script('delivery/close-plan.mjs')} --check inside that worktree.`,
  'Do not fix anything. Return the JSON: passed, worktree (the delivery worktree\'s absolute path), failures (command, a two-line summary of each failure, and file and line when it names one).',
].filter(Boolean).join('\n');
let check = await agent(checkPrompt(false), { schema: CHECK_REPORT, label: 'check' });
if (!check) check = { passed: false, failures: [{ command: 'check', summary: 'the check agent stopped without a report' }] };
if (isPath(check.worktree)) deliveryWt = check.worktree;
// The assembly stops the run on a conflict or on a merge that failed without one (assemble-delivery.mjs "failed":
// untracked files in the way, a hook, a lock); a failed check with neither field and no failure listed is one too.
if (check.conflict || check.error || (!check.passed && !(check.failures || []).length)) {
  result.status = 'failed';
  result.findings.push({ severity: 'blocker', problem: check.conflict ? `merge conflict between blocks: ${check.conflict}` : `the delivery branch could not be assembled: ${check.error || 'the check failed without saying why'}` });
  return result;
}

// ---- Review ----
phase('Review');
const reviewPrompt = (lenses, range = `${base}...delivery/${delivery}`, what = `branch delivery/${delivery}`) => [
  'You are the zero-friction reviewer; you are read-only.',
  `Review ${what} against ${base} (git diff ${range}) with these lenses: ${lenses.join(', ')}.`,
  `The branch's checkout is ${wtText()}: run the review scripts there.`,
  `The plan is ${planDir ? `${planDir}/plan.md` : `${dir}/plan.md`}; the specs it lists say what is right.`,
  'For the project-rules lens, read the SKILL.md files that config.mjs for <file> (run in that checkout) lists in skillFiles for each touched file.',
  'Return the JSON: findings (severity blocker or suggestion, file, line, problem, fix), pendingDecisions (only what the person must decide) and rulesApplied (the skills you read).',
].join('\n');
const addReview = (r) => {
  if (!r) return;
  result.findings.push(...(r.findings || []));
  for (const x of r.rulesApplied || []) if (!result.rulesApplied.includes(x)) result.rulesApplied.push(x);
  for (const d of r.pendingDecisions || []) result.decisions.push({ block: 'review', decision: d });
};
// A large delivery (reviewing: "one reviewer per block, then a final one") gets a review of each block's own branch
// first, in parallel, with the lenses that judge a block alone; the final review then looks at the whole.
// At most maxParallel of them at once, as in the Implement phase.
if (input.size === 'large' && blocks.length > 1) {
  for (let i = 0; i < blocks.length; i += MAX_PARALLEL) {
    const per = await Promise.all(blocks.slice(i, i + MAX_PARALLEL).map((b) => agent(reviewPrompt(['correctness', 'project-rules'], `${base}...${branchOf(b.name)}`, `block ${b.name} (branch ${branchOf(b.name)})`), { schema: REVIEW_REPORT, label: `review block ${b.name}`, agentType: 'zero-friction:reviewer' })));
    per.forEach(addReview);
  }
}
const reviews = input.parallelReview
  ? await Promise.all(LENSES.map((l) => agent(reviewPrompt([l]), { schema: REVIEW_REPORT, label: `review ${l}`, agentType: 'zero-friction:reviewer' })))
  : [await agent(reviewPrompt(LENSES), { schema: REVIEW_REPORT, label: 'review', agentType: 'zero-friction:reviewer' })];
reviews.forEach(addReview);
if (result.decisions.length) {
  result.status = 'needs-decision';
  return result;
}

// ---- Fix (one round) ----
const blockers = result.findings.filter((f) => f.severity === 'blocker');
if (!check.passed || blockers.length) {
  phase('Fix');
  const failing = check.passed ? [] : check.failures;
  // Not agentType 'zero-friction:implementer': that agent declares isolation: worktree, so it would start in a new,
  // empty worktree and the write guard would keep it out of the delivery worktree it must fix. Its edits are checked
  // by the "check again" step and by the second review below.
  const fixed = await agent([
    `Fix delivery ${delivery} in ${wtText()} (branch delivery/${delivery}) and commit there, in the project's convention (skill writing-commit-messages).`,
    'Before the first edit, note `git rev-parse HEAD` in that worktree: it is "from" in your report.',
    `From ${pluginRoot}/agents/implementer.md, follow "While writing" (the files to touch are the ones the items below need) and the first paragraph of "Finishing" (the checks). There is no block file: write none, and do not write plan.md.`,
    failing.length ? `Failing checks:\n${failing.map((f) => `- ${f.command}: ${f.summary}`).join('\n')}` : '',
    blockers.length ? `Review blockers:\n${blockers.map((f) => `- ${f.file || ''}${f.line ? `:${f.line}` : ''} ${f.problem} → ${f.fix || ''}`).join('\n')}` : '',
    'Fix only these. A blocker that is a behaviour bug gets its reproducing test first, seen failing, and committed before the fix when the project asks for separate test commits (TDD). If a fix needs the person, return it as a pending decision.',
    'Return the JSON report: status (done only when every item above is fixed and committed), summary, pendingDecisions, from, files.',
  ].filter(Boolean).join('\n'), { schema: FIX_REPORT, label: 'fix' });
  for (const d of (fixed && fixed.pendingDecisions) || []) result.decisions.push({ block: 'fix', decision: d });
  if (result.decisions.length) { result.status = 'needs-decision'; return result; }
  if (!fixed || fixed.status !== 'done') {
    result.status = 'failed';
    result.findings.push({ severity: 'blocker', problem: `the fix round did not finish: ${(fixed && fixed.summary) || 'the agent stopped without a report'}` });
    return result;
  }
  check = (await agent(checkPrompt(true), { schema: CHECK_REPORT, label: 'check again' })) || { passed: false, failures: [{ command: 'check', summary: 'the check agent stopped without a report' }] };
  if (!check.passed) {
    result.status = 'failed';
    result.findings.push(...(check.failures || []).map((f) => ({ severity: 'blocker', problem: `${f.command}: ${f.summary}` })));
    return result;
  }
  // Every fix changed code, from a failing check as much as from a review blocker, so a reviewer reads it (base rule
  // 7) unless fix-size.mjs finds the fixes small and within the lines the items named (reviewing, "After the fixes").
  // The fix agent's own word is not enough.
  const named = [...failing, ...blockers].filter((f) => f.file && /^[\w./@+-]+$/.test(f.file) && Number.isInteger(f.line) && f.line > 0).map((f) => `${f.file}:${f.line}`);
  let small = false;
  if (isSha(fixed.from) && named.length) {
    const size = await agent([
      `Run inside ${wtText()}: ${script('checks/fix-size.mjs')} --from ${fixed.from} --findings "${named.join(',')}" --json. Change nothing.`,
      'Return the JSON: ok (true only when it exited 0: the fixes are small and touch only the named lines), note (its reason in one line otherwise).',
    ].join('\n'), { schema: STEP_REPORT, label: 'fix size' });
    small = !!(size && size.ok);
  }
  if (small) log('the fixes are small and touch only the lines the findings named (fix-size.mjs): no second review');
  else {
    const range = isSha(fixed.from) ? `${fixed.from}..delivery/${delivery}` : `${base}...delivery/${delivery}`;
    const again = await agent([
      reviewPrompt(LENSES),
      `This is a second look after the fix round: read what it changed (git diff ${range}). Report a new blocker only when the fix caused it.`,
      blockers.length ? `Report each of these blockers that is still open as a blocker again:\n${blockers.map((f) => `- ${f.file || ''} ${f.problem}`).join('\n')}` : '',
    ].filter(Boolean).join('\n'), { schema: REVIEW_REPORT, label: 'review again', agentType: 'zero-friction:reviewer' });
    const open = again ? (again.findings || []).filter((f) => f.severity === 'blocker') : blockers;
    result.findings = [...result.findings.filter((f) => f.severity !== 'blocker'), ...(again ? (again.findings || []).filter((f) => f.severity !== 'blocker') : []), ...open];
    for (const d of (again && again.pendingDecisions) || []) result.decisions.push({ block: 'review', decision: d });
    if (result.decisions.length) { result.status = 'needs-decision'; return result; }
    if (!again && !blockers.length) { result.status = 'failed'; result.findings.push({ severity: 'blocker', problem: 'the review of the fix round stopped without a report' }); return result; }
    if (open.length) { result.status = 'failed'; return result; }
  }
}

// The final review is recorded in the plan, so ready.mjs and push.mjs know it ran (a delivery was once called ready
// with no review of the whole).
const recorded = await agent([
  `Run: ${script('delivery/ready.mjs')} reviewed ${delivery} --by run-delivery --findings ${result.findings.length}${planDir ? ` --dir "${planDir}"` : ''}`,
  `Run it ${fromPlan}. Change nothing else. Return the JSON: ok, note (one line when it failed).`,
].join('\n'), { schema: STEP_REPORT, label: 'record review' });
if (!recorded || !recorded.ok) {
  result.status = 'failed';
  result.findings.push({ severity: 'blocker', problem: `the final review could not be recorded in the plan: ${(recorded && recorded.note) || 'no report'}` });
  return result;
}

// ---- Finalize ----
phase('Finalize');
result.branch = `delivery/${delivery}`;
if (mode === 'pr') {
  // push.mjs refuses a branch whose delivery is not ready, and what is still missing then (the manual test list,
  // evidence) is filled by the main session with the person after this run (handling-requests). So the run asks
  // ready.mjs first and, while it is not ready, returns what is missing and opens no PR; delivering opens it later.
  // ready.mjs reads the changed files, records, new units and the full check of the tree it runs in: the delivery
  // worktree, not the plan's checkout; --dir points it at the plan (and the evidence beside it).
  const ready = await agent([
    `Run inside ${wtText()}: ${script('delivery/ready.mjs')} ${delivery} --json --dir "${planDir || `<the absolute delivery folder ${dir}, from ${script('delivery/status.mjs')} --json "dir">`}". Change nothing.`,
    'Return the JSON: ready (true when it exited 0), missing (one line per item it lists as missing or to check, starting with its owner, "agent:" or "person:"; empty when ready), note (one line when it could not run).',
  ].join('\n'), { schema: READY_REPORT, label: 'ready' });
  if (!ready || !ready.ready) {
    result.missing = (ready && ready.missing && ready.missing.length) ? ready.missing : [(ready && ready.note) || 'ready.mjs did not report'];
    // An item only the person can settle (a pending decision, the OK for a break) is a decision, not evidence to make.
    const theirs = result.missing.filter((m) => /^\s*person\s*:/i.test(m));
    for (const m of theirs) result.decisions.push({ block: 'ready', decision: m.replace(/^\s*person\s*:\s*/i, '') });
    result.status = theirs.length ? 'needs-decision' : 'ready-for-evidence';
    log(`delivery ${delivery} on ${result.branch}: ${result.missing.length} item(s) before the PR${theirs.length ? `, ${theirs.length} for the person` : ''}`);
    return result;
  }
  const fin = await agent([
    `Open the pull request for delivery ${delivery}. Follow step 3 of ${pluginRoot}/skills/delivering/SKILL.md and the reference for the git host that \`${script('config/config.mjs')} get gitHost\` gives (run it ${fromPlan}), without its tracker event (prOpened): the main session runs it with the person.`,
    `In ${wtText()} (branch delivery/${delivery}), push it with ${script('delivery/push.mjs')} (never git push directly; it runs the checks a branch must pass and the project's own push command), and open one PR into ${base} with a short summary from ${planDir ? `${planDir}/plan.md` : `${dir}/plan.md`} and the issue key when there is one.`,
    'Do not merge and do not watch the pipeline; the main session does that with the person.',
    'Return the JSON: ok, pr (the URL), note (one line when something failed).',
  ].join('\n'), { schema: FINAL_REPORT, label: 'open PR' });
  if (!fin || !fin.ok) { result.status = 'failed'; result.findings.push({ severity: 'blocker', problem: `could not open the PR: ${(fin && fin.note) || 'no report'}` }); return result; }
  result.pr = fin.pr || '';
} else if (mode === 'staged') {
  // The person asked for the work on the branch the session is on, staged, with no commit and no PR: the blocks
  // still ran isolated, checked and reviewed; only the result lands as staged changes for them to test.
  const fin = await agent([
    `Bring delivery ${delivery} into the checkout this session works in${planCheckout ? ` (${planCheckout})` : ''} as staged changes, with no commit and no PR: the person asked for the work on the current branch.`,
    `In that checkout run: git diff --binary ${base}...delivery/${delivery} | git apply --index --3way. On a conflict, stop and return ok=false with the files in note; do not resolve it.`,
    'Do not commit, push or open a PR. Return the JSON: ok, note (one line when something failed).',
  ].join('\n'), { schema: FINAL_REPORT, label: 'stage' });
  if (!fin || !fin.ok) { result.status = 'failed'; result.findings.push({ severity: 'blocker', problem: `could not stage the delivery: ${(fin && fin.note) || 'no report'}` }); return result; }
  result.staged = true;
}
log(`delivery ${delivery} ready on ${result.branch}${result.pr ? ` (${result.pr})` : ''}`);
return result;
