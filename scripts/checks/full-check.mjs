#!/usr/bin/env node
// Runs every item of commands.fullCheck (and each project's own) from the repository root, reports each by name, and
// when all pass records a stamp for the tree the run stands for: HEAD's on a clean working tree, else the tree of the
// uncommitted changes as they would be committed with every change staged (full-check/tree.mjs), so the commit or
// amend made from staged changes that passed already has the pass (sessions on one monorepo ran it three times on staged
// changes and were told each time to commit and run it again). push.mjs asks for a stamp on the tree of HEAD, so a push
// never goes with a list of checks picked by hand (one session left out a restricted lint and pushed with it failing).
// The stamp lives in git's common directory (<git-common-dir>/zero-friction/full-check.json), one per branch, with
// each item's duration and Nx's own summary (tasks run, read from cache) of the run that recorded it.
// A check whose every error line is a live known failure of that command (known-failures.mjs: the person accepted it
// as outside the work) counts as passed and is reported as known, so ready.mjs does not ask for a pass that only the
// person's fix apart can give.
// Proportional to what changed since the branch's last pass (carryPlan): when every path that differs between the
// stamped tree and this one is one no check reads (lib/unchecked.mjs: agent tooling, plugin state), the pass carries
// over and nothing runs; when the paths fall only in projects nothing else reads (app, e2e, docs) that list their own
// items, only those projects' items, the e2e projects' and the top-level ones run. Anything else runs everything. An
// amend that only took a hook out of .claude/settings.json once asked for many minutes of lint, build and e2e again.
// In an Nx workspace (nx.json at the root; fullCheckAffected: false turns it off), an item left to run that is
// `nx run-many -t <targets>` over the whole workspace, and that the last pass ran with the same command, runs as
// `nx affected -t <targets>` from the tree that passed (full-check/nx.mjs), and passes for the new tree.
// After a build fails, the items that need it (test, e2e, coverage, Storybook) are skipped and listed as such
// (full-check/skip.mjs); lint, types, format and the rest still run. --keep-going runs them all.
// Usage: full-check.mjs [--all] [--keep-going] [--json] | full-check.mjs status [--json]
//   --all runs every item in full, also on a tree that already passed or would carry over.
// Exit: 0 all passed, known failures included, or carried over (status: passed or carried for this tree), 1 a check
// failed (or status: no pass for this tree), 2 no fullCheck items.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, checkList } from '../lib/config.mjs';
import { spawnSync } from 'node:child_process';
import { shCheck, tryGit, gitCommonDir, MAX_BUFFER } from '../lib/run.mjs';
import { tail } from '../lib/hookio.mjs';
import { currentBranch, ownBase } from '../lib/branch-start.mjs';
import { classify } from './known-failures.mjs';
import { projectFor } from '../lib/config/project.mjs';
import { carriesOver, readsWholeRepo } from '../lib/unchecked.mjs';
import { workingTree, treeError } from './full-check/tree.mjs';
import { affectedRun, affectedEnabled, affectedRange, nxSummary, outsideNxProjects } from './full-check/nx.mjs';
import { skippedBy } from './full-check/skip.mjs';

// The items to run, each once: the top-level list, then each project's own, with the project that lists it (null for
// the top-level list; an item both list counts as top-level).
export function fullCheckEntries(config) {
  const seen = new Set();
  const out = [];
  const all = [...checkList(config.commands?.fullCheck).map((x) => ({ ...x, project: null })), ...(config.projects || []).flatMap((p) => checkList(p.commands?.fullCheck).map((x) => ({ ...x, project: p })))];
  for (const x of all) {
    if (seen.has(x.run)) continue;
    seen.add(x.run);
    out.push(x);
  }
  return out;
}
export function fullCheckItems(config) {
  return fullCheckEntries(config).map(({ project, ...x }) => x);
}

// Projects whose code no other project reads: a change there can break only its own checks and the e2e suites.
const LEAF = new Set(['app', 'e2e', 'docs']);

// The working tree (tracked changes and untracked files) as the far end of carryPlan, for a run on a tree that is not
// committed yet.
export const WORKING_TREE = ':working-tree';

// What a pass on `fromTree` still says about `toTree` (or the working tree, WORKING_TREE): { paths, checked, run,
// carried } with item names, or null when git cannot compare the two trees (one is gone). `run` empty: the whole pass
// carries over. With the stamp of that pass, an item it did not run (a new one, or one whose command changed) runs
// too. `checked` counts the paths a project-scoped check reads; the items that read the whole repository
// (readsWholeRepo: formatters, whole-tree lint) also run when a path no other check reads changed, since
// `prettier --check .` reads .claude/settings.json too.
export function carryPlan(root, config, fromTree, toTree, stamp = null) {
  if (!fromTree || !toTree) return null;
  const working = toTree === WORKING_TREE;
  const out = tryGit(['diff', '-z', '--name-only', '--no-renames', fromTree, ...(working ? [] : [toTree])], root);
  if (out === null) return null;
  const extra = working ? (tryGit(['ls-files', '-z', '--others', '--exclude-standard'], root) || '').split('\0') : [];
  const paths = [...new Set([...out.split('\0'), ...extra].filter(Boolean))];
  const all = fullCheckEntries(config);
  const unseen = (x) => stamp && (!(stamp.names || []).includes(x.name) || (stamp.runs && stamp.runs[x.name] !== x.run));
  const fresh = all.filter(unseen);
  const entries = all.filter((x) => !unseen(x));
  const runs = all.map((x) => x.run);
  const checked = paths.filter((f) => !carriesOver(config, f, runs));
  const tooling = paths.length > checked.length;
  const wide = (x) => tooling && readsWholeRepo(x.run);
  const names = (list) => list.map((x) => x.name);
  if (!checked.length) return { paths, checked: 0, run: names([...fresh, ...entries.filter(wide)]), carried: names(entries.filter((x) => !wide(x))) };
  const touched = new Set();
  for (const f of checked) {
    const p = projectFor(config, f);
    // outside: the paths in no project folder of the config (a root file), checked against Nx's own project folders
    // before a run is narrowed to `nx affected` (full-check/nx.mjs outsideNxProjects): Nx marks nothing affected for a
    // root file no input declares, so such a change runs everything as it is.
    if (!p || p.path === '.' || !LEAF.has(p.type)) {
      const outside = checked.filter((g) => { const q = projectFor(config, g); return !q || q.path === '.'; });
      return { paths, checked: checked.length, run: names(all), carried: [], ...(outside.length ? { outside } : {}) };
    }
    touched.add(p);
  }
  const again = (x) => !x.project || x.project.path === '.' || touched.has(x.project) || x.project.type === 'e2e' || wide(x);
  return { paths, checked: checked.length, run: names([...fresh, ...entries.filter(again)]), carried: names(entries.filter((x) => !again(x))) };
}

// Whether the commit a branch or session started from stands for a pass: it is in the history of origin/<base>
// (gitHost.baseBranch or the remote's default branch), which the pipeline checks, or a recorded pass of some branch is
// on its very tree. A branch started from a commit of an unpushed branch that never passed carries nothing from it.
export function startPassed(root, config, commit, stamps = readStamps(root)) {
  if (!commit) return false;
  const tree = tryGit(['rev-parse', `${commit}^{tree}`], root);
  if (tree && Object.values(stamps || {}).some((s) => s && s.tree === tree)) return true;
  const def = (tryGit(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], root) || '').replace(/^origin\//, '');
  for (const b of [...new Set([config.gitHost?.baseBranch || 'main', def].filter(Boolean))]) {
    if (tryGit(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${b}`], root) && tryGit(['merge-base', '--is-ancestor', commit, `refs/remotes/origin/${b}`], root) !== null) return true;
  }
  return false;
}

// A branch with no pass of its own that changes, since a start that passed (startPassed), only paths no
// project-scoped check reads: { from, plan }, where plan.run holds the whole-repository items left to run (empty: it
// needs no pass of its own). Null otherwise.
function baseCarry(root, config, tree, stamps, to = tree) {
  const start = ownBase(root, config);
  const from = start && tryGit(['rev-parse', `${start}^{tree}`], root);
  if (!from || (from === tree && to === tree) || !startPassed(root, config, start, stamps)) return null;
  const plan = carryPlan(root, config, from, to);
  return plan && plan.paths.length && !plan.checked ? { from, plan } : null;
}

const stampFile = (root) => {
  const common = gitCommonDir(root);
  return common ? path.join(common, 'zero-friction', 'full-check.json') : null;
};
const treeOf = (root) => tryGit(['rev-parse', 'HEAD^{tree}'], root);
// Changes git does not hold in HEAD's tree, untracked files included (a new file the checks read but the commit would
// leave out), apart from the plugin's own folder and the worktree slot file. Null when git cannot tell.
// Read untrimmed: tryGit trims, which took the leading space of a first line " M a.js", so an unstaged change read
// as staged.
export function workingChanges(root) {
  const r = spawnSync('git', ['-c', 'core.quotePath=false', 'status', '--porcelain'], { cwd: root, encoding: 'utf8', maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) return null;
  const out = r.stdout || '';
  return out.split('\n').filter(Boolean).filter((l) => !/^[ MADRCUT?!]{1,2}\s+"?(\.zero-friction\/|\.zf-slot"?$)/.test(l));
}

// The untracked files among workingChanges(): the pass on the working tree counts them, the commit leaves them out
// unless staged, so every place that reports a missing pass (this script, push.mjs, ready.mjs, the exit gate) names
// them.
export function untrackedFiles(changes) {
  return (changes || []).filter((l) => l.startsWith('??')).map((l) => l.replace(/^\?\?\s+/, '').replace(/^"(.*)"$/, '$1'));
}
export function untrackedNote(files) {
  if (!files.length) return '';
  return `untracked files ${files.slice(0, 5).join(', ')}${files.length > 5 ? `, … (${files.length})` : ''} are not in the commit: stage (git add), ignore or remove them`;
}

function readStamps(root) {
  const f = stampFile(root);
  try { return f ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; } catch { return {}; }
}

// The paths of workingChanges() lines ("XY path", "XY old -> new", quoted when git quotes them).
const linePaths = (lines) => (lines || []).flatMap((l) => l.slice(3).split(' -> ')).map((f) => f.replace(/^"(.*)"$/, '$1'));

// { stamped, tree, at, names, uncommitted?, passUncommitted?, carried?, plan? } for the current branch: stamped is true
// when the last full pass was on the tree that stands for the work, or (with config) when it carries over to it
// because only paths no check reads changed since; carried then says from which tree and which paths. plan: what
// full-check.mjs would run when it does not carry. That tree is HEAD's, or with uncommitted changes (unless
// `committed`, as push.mjs asks, since it pushes HEAD) the tree they make with every change staged: uncommitted is then
// true. passUncommitted: the last pass was on such a tree, and it is not this one.
export function fullCheckStatus(root, config = null, { committed = false, tree: given = null } = {}) {
  const branch = currentBranch(root) || 'HEAD';
  const stamps = readStamps(root);
  const s = stamps[branch];
  const head = treeOf(root);
  const tree = given || (committed ? head : standsFor(root, head)) || head;
  const base = { branch, tree, at: s?.at || null, names: s?.names || [], ...(tree !== head ? { uncommitted: true } : {}), ...(s?.uncommitted && s.tree !== tree ? { passUncommitted: true } : {}) };
  // The pass on this very tree holds for the items it ran with the commands they have now: an item added since, or
  // one whose command changed in the config, still runs (the plan names it), and the tree is not stamped until it has.
  if (s && s.tree === tree) {
    const stale = config ? fullCheckEntries(config).filter((x) => !(s.names || []).includes(x.name) || (s.runs && s.runs[x.name] !== x.run)).map((x) => x.name) : [];
    if (!stale.length) return { ...base, stamped: true, ...(s.carried ? { carried: s.carried } : {}) };
    return { ...base, stamped: false, plan: { paths: [], checked: 0, run: stale, carried: fullCheckEntries(config).map((x) => x.name).filter((n) => !stale.includes(n)), commands: true } };
  }
  const plan = s && config ? carryPlan(root, config, s.tree, tree, s) : null;
  if (plan && !plan.run.length) return { ...base, stamped: true, carried: { from: s.tree, at: s.at, paths: plan.paths } };
  // No pass on this branch yet, and the branch changes only paths no check reads since a start that passed: it adds
  // nothing a check would see, so it needs no pass of its own (its base is what the pipeline checks). The items that
  // read the whole repository still run (plan).
  if (!s && config) {
    const own = baseCarry(root, config, tree, stamps);
    if (own && !own.plan.run.length) return { ...base, stamped: true, carried: { from: own.from, base: true, paths: own.plan.paths } };
    if (own) return { ...base, stamped: false, plan: own.plan };
  }
  return { ...base, stamped: false, ...(plan ? { plan } : {}) };
}

// The tree a run or a status stands for: HEAD's on a clean working tree, else that of the uncommitted changes with
// every change staged. Null when git cannot tell or cannot write it.
function standsFor(root, head = treeOf(root)) {
  const changes = workingChanges(root);
  if (changes === null) return null;
  return changes.length ? workingTree(root) : head;
}

// One line for a pass carried over to this tree, for full-check.mjs, push.mjs and ready.mjs.
export function describeCarried(c) {
  const shown = c.paths.slice(0, 4).join(', ') + (c.paths.length > 4 ? `, … (${c.paths.length})` : '');
  if (c.base) return `the branch changes only ${shown} since it started, which ${c.partial ? `only ${c.ran?.length ? c.ran.join(', ') : 'the whole-repository checks'} read` : 'no check reads'}, so ${c.partial ? `${c.items.join(', ')} need no pass of their own` : 'it needs no pass of its own'}`;
  return `the full check passed on an earlier tree of this branch (${c.at || c.from.slice(0, 8)})${c.partial ? ` for ${c.items.join(', ')}` : ''} and only ${shown} changed since, which ${c.partial ? 'those checks do not read' : 'no check reads'}`;
}

// What a pass recorded for uncommitted changes means for the commit, for this script's report and push.mjs: the
// changes git would leave out of a commit made now (unstaged, untracked) are named, so they get staged as they are.
// It never says to commit: a project may hold commits for the person's yes.
export function uncommittedNote(changes) {
  const left = (changes || []).filter((l) => l.startsWith('??') || (l[1] && l[1] !== ' '));
  const shown = linePaths(left).slice(0, 5).join(', ') + (left.length > 5 ? `, … (${left.length})` : '');
  return left.length
    ? `the pass counts for the commit made from these changes once every one is staged as it is (git add ${shown}); a commit without some of them runs again what they reach`
    : 'the pass counts for the commit made from the staged changes as they are (an amend too)';
}

export const MOVED_NOTE = 'the files changed during the run (a formatter or fixer rewrote them, or HEAD moved): nothing is recorded, since no check passed on the tree as it is now; stage or commit the result and run it again (only what changed runs)';

const duration = (ms) => (ms >= 60000 ? `${Math.floor(ms / 60000)}m ${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}s` : `${Math.round(ms / 100) / 10}s`);

export function runFullCheck(root, config, { timeoutMs = 3600e3, all = false, keepGoing = false } = {}) {
  const items = fullCheckItems(config);
  const changes = workingChanges(root);
  const untracked = untrackedFiles(changes);
  const stamps = readStamps(root);
  const branch = currentBranch(root) || 'HEAD';
  const prev = stamps[branch];
  const head = treeOf(root);
  // The tree this run stands for (null: git cannot write it, so the run's plan reaches the working tree and nothing is
  // recorded).
  const tree = standsFor(root, head);
  const whyNoTree = tree ? '' : treeError();
  const startCommit = tryGit(['rev-parse', 'HEAD'], root);
  // Already passed on this tree, or carried over to it: nothing runs unless --all.
  if (!all && items.length && tree) {
    const st = fullCheckStatus(root, config, { tree });
    if (st.stamped) return { passed: true, stamped: true, already: true, at: st.at, ...(st.uncommitted ? { uncommitted: true } : {}), ...(st.carried ? { carried: st.carried } : {}), dirty: false, untracked, results: [] };
  }
  const to = tree || WORKING_TREE;
  const own = !all && items.length && !prev ? baseCarry(root, config, tree || head, stamps, to) : null;
  const plan = !all && items.length ? (prev ? carryPlan(root, config, prev.tree, to, prev) : own?.plan || null) : null;
  const toRun = plan ? items.filter((x) => plan.run.includes(x.name)) : items;
  // nx affected from the tree that passed, for an item the last pass ran with this very command.
  // Not when the plan runs everything because a path outside every project changed (plan.outside, also outside every
  // folder with a project.json or package.json of its own).
  const nx = !!(plan && prev && tree && affectedEnabled(root, config) && !outsideNxProjects(root, plan.outside || []).length);
  const ranBefore = (x) => (prev?.names || []).includes(x.name) && (!prev.runs || prev.runs[x.name] === x.run);
  let range;
  const results = [];
  const failed = [];
  for (const x of toRun) {
    const by = keepGoing ? null : skippedBy(x, failed);
    if (by) { results.push({ name: x.name, run: x.run, ok: false, skipped: by.name, output: '' }); continue; }
    let cmd = x.run;
    if (nx && ranBefore(x) && affectedRun(x.run, 'base')) {
      if (range === undefined) range = affectedRange(root, prev.tree, tree);
      if (range) cmd = affectedRun(x.run, range.base, range.head);
    }
    const start = Date.now();
    const r = shCheck(cmd, root, timeoutMs);
    const ms = Date.now() - start;
    let known = null;
    if (!r.ok) { try { const k = classify(root, x.run, r.output); if (!k.unknown.length) known = [...new Set(k.matched.map((m) => m.id))]; } catch {} }
    if (!r.ok && !known) failed.push(x);
    const summary = nxSummary(r.output);
    results.push({ name: x.name, run: x.run, ...(cmd !== x.run ? { ran: cmd, affected: true } : {}), ok: r.ok, ms, ...(summary.length ? { summary } : {}), ...(known ? { known } : {}), ...(r.crash ? { crash: r.crash } : {}), output: r.ok ? '' : tail(r.output, 3000) });
  }
  const carried = plan ? { from: prev ? prev.tree : own.from, ...(prev ? { at: prev.at } : { base: true, ran: plan.run }), paths: plan.paths, items: plan.carried, ...(toRun.length ? { partial: true } : {}) } : null;
  for (const name of carried?.items || []) results.push({ name, run: items.find((x) => x.name === name)?.run || '', ok: true, carried: true, output: '' });
  const passed = items.length > 0 && results.every((r) => r.ok || r.known);
  // The tree now, before anything is recorded: a check that edits files (a formatter, eslint --fix, a build that
  // rewrites a tracked file) or an amend during the run leaves a tree no check passed on as it is, and the tree it
  // started on is not what gets committed either, so nothing is recorded (a stamp on the starting tree once let the push
  // accept HEAD with the unformatted file the formatter had just rewritten in the working tree).
  const now = passed && tree ? standsFor(root, treeOf(root)) : null;
  const moved = !!(passed && tree && now !== tree);
  let stamped = false;
  if (passed && tree && !moved) {
    const f = stampFile(root);
    if (f) {
      const known = [...new Set([...results.flatMap((r) => r.known || []), ...(carried?.items.length ? prev?.known || [] : [])])];
      const report = Object.fromEntries(results.filter((r) => !r.carried).map((r) => [r.name, { ms: r.ms, ...(r.ran ? { ran: r.ran } : {}), ...(r.summary ? { summary: r.summary } : {}) }]));
      stamps[branch] = { tree, commit: startCommit, at: new Date().toISOString(), names: items.map((x) => x.name), runs: Object.fromEntries(items.map((x) => [x.name, x.run])), ...(tree !== head ? { uncommitted: true } : {}), ...(known.length ? { known } : {}), ...(carried?.items.length ? { carried } : {}), report };
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(stamps, null, 2));
      stamped = true;
    }
  }
  const dirty = passed && !stamped && !moved;
  return { passed, stamped, ...(moved ? { moved: true, tree, note: MOVED_NOTE } : {}), ...(stamped && tree !== head ? { uncommitted: true, tree, note: uncommittedNote(changes) } : {}), dirty, ...(dirty && !tree ? { treeError: whyNoTree } : {}), untracked, ...(carried?.items.length ? { carried } : {}), results };
}

// One line per item: its verdict, name, time and command (the affected one in place of run-many), then Nx's summary.
function itemLine(x) {
  const verdict = x.carried ? 'carried' : x.skipped ? 'skipped' : x.ok ? (x.crash ? `pass (after one retry: it crashed, ${x.crash}; see unstable.mjs)` : 'pass') : x.known ? `known (${x.known.join(', ')}; accepted, handled apart)` : 'FAIL';
  const time = x.ms === undefined ? '' : ` (${duration(x.ms)})`;
  const cmd = x.skipped ? ` (not run: ${x.skipped} failed and it needs what that builds; --keep-going runs it)` : x.ran ? `: ${x.ran} (nx affected from the tree that passed, in place of: ${x.run})` : x.run ? `: ${x.run}` : '';
  const nx = (x.summary || []).map((l) => `\n    Nx: ${l}`).join('');
  return `${verdict} ${x.name}${time}${cmd}${nx}${x.ok || x.known || x.skipped || x.carried ? '' : `\n${x.output}`}`;
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'all', 'keep-going']);
  const { root, config } = loadConfig();
  if (_[0] === 'status') {
    const s = fullCheckStatus(root, config);
    const where = s.uncommitted ? 'the uncommitted changes (with every change staged)' : 'this tree';
    const text = s.carried && !s.carried.partial ? `Full check carries over to ${where}: ${describeCarried(s.carried)}.`
      : s.stamped ? `Full check passed on ${where} (${s.at})${s.carried ? `; ${describeCarried(s.carried)}` : ''}${s.uncommitted ? `; ${uncommittedNote(workingChanges(root))}` : ''}.`
      : s.plan?.carried.length ? `No full check passed on ${where} yet: full-check.mjs runs ${s.plan.run.join(', ')}; ${s.plan.carried.join(', ')} carry over.`
      : `No full check passed on ${where} yet: run full-check.mjs.`;
    console.log(flags.json ? JSON.stringify(s) : text);
    process.exit(s.stamped ? 0 : 1);
  }
  if (!fullCheckItems(config).length) { console.error('No commands.fullCheck items in the config.'); process.exit(2); }
  const r = runFullCheck(root, config, { all: !!flags.all, keepGoing: !!flags['keep-going'] });
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else if (r.already) console.log(`${r.carried && !r.carried.partial ? `Nothing ran: ${describeCarried(r.carried)}` : `Already passed on ${r.uncommitted ? 'the uncommitted changes' : 'this tree'} (${r.at}); nothing ran`}. --all runs every item again.`);
  else {
    for (const x of r.results) console.log(itemLine(x));
    if (r.carried) console.log(`Carried over: ${describeCarried(r.carried)}.`);
    if (r.dirty) console.log(`All passed, but git could not write the tree of the uncommitted changes${r.treeError ? ` (${r.treeError})` : ''}, so the pass is not recorded: fix what git says, then run it again (only what changed runs).`);
    if (r.moved) console.log(`All passed, but ${r.note}.`);
    else if (r.stamped) console.log(r.uncommitted ? `All passed; recorded for the uncommitted changes (tree ${r.tree.slice(0, 8)}): ${r.note}.` : 'All passed; recorded for this tree.');
  }
  process.exit(r.passed ? 0 : 1);
}
