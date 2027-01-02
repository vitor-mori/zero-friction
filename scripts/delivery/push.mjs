#!/usr/bin/env node
// Pushes the current branch after the checks a branch must pass before it leaves the machine.
// The remote name is the branch without worktree.branchPrefix, with worktree.remotePrefix in front, so a worktree
// branch "DEV-1234" (or "worktree-DEV-1234") reaches the remote as "<remotePrefix>DEV-1234".
// gitHost.push, when set, is the project's own push command and runs in place of git push
// ({branch} the local branch, {remoteBranch} the name on the remote, each quoted for the shell when it holds more
// than letters, digits and @%+=:,./-, refused inside a longer quoted word then; {force} "--force" when asked).
// The plain git push runs without a shell.
// A branch that carries an open delivery (delivery/<id>, <id> or <branchPrefix><id>) goes only once ready.mjs finds
// nothing missing; a work-in-progress push the person asked for (to go on from another machine) passes --wip, which
// also skips the full check. A full-check pass carries over from an earlier tree of the branch when only paths no check
// reads changed since (checks/full-check.mjs, lib/unchecked.mjs); the report says so (fullCheckCarried). The pass must
// stand for HEAD's tree: one recorded for staged changes counts once the commit (or amend) made from them is HEAD.
// What the push verifies follows fullCheckBeforePush (pushVerification): true asks for the full check on every push,
// false for none; unset or "auto" asks for it when the project file lists commands.fullCheck, except that with a PR
// pipeline (gitHost.kind set, mode pr, a CI file on HEAD) the pipeline runs the whole suite, so the push needs only
// the affected checks and tests of the branch's files on HEAD's tree (checks/affected/pass.mjs: a pass recorded for that tree,
// else push.mjs runs them itself and records the pass), and the full check only when the change reaches what the
// affected checks do not cover (root and workspace config, a lockfile, CI files, build config, a deleted file, a file
// whose project lists no affected checks). The report says what was verified and that the pipeline runs the rest
// (verified; delivering step 4 watches it with pr-pipeline.mjs). Principles: dev/PRINCIPLES.md (parsimony, speed).
// With commits.landing "single" and more than one commit, --squash joins the branch's own commits first (commit.mjs
// squash, under the first commit's message with the later change lines) and pushes with a lease when the old commits
// were on the remote; it refuses when a commit has another author (writing-commit-messages, "One commit per branch").
// Usage: push.mjs [--force] [--squash] [--dry-run] [--json] [--skip-full-check] [--wip]
// Exit: 0 pushed (or would push), 1 refused by a check, 2 usage, 3 the push failed (the remote changed, no access).
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { tryGit, sh, shellQuote, spawnCmd } from '../lib/run.mjs';
import { trackedDeliveryFiles } from './close-plan.mjs';
import { gateSingle, branchCommits, foreignCommits, published } from '../commits/commit.mjs';
import { PLUGIN_ROOT } from '../lib/config.mjs';
import { frozenChanges, mirrorDiff, describeMirror } from '../lib/gates.mjs';
import { fullCheckItems, fullCheckStatus, describeCarried, uncommittedNote, workingChanges, untrackedFiles, untrackedNote } from '../checks/full-check.mjs';
import { reachedGates, describeGate } from '../checks/gates.mjs';
import { withWslDistro } from '../lib/platform.mjs';
import { records } from './records.mjs';
import { readiness } from './ready.mjs';
import { listDeliveries, readDelivery, validId } from '../lib/delivery.mjs';
import { DELIVERIES, deliveryDir } from '../lib/config.mjs';
import { affectedGroups, checkedFiles, runAffectedTests, TEST_BUDGET } from '../checks/affected.mjs';
import { affectedPassed, readAffectedPass, recordAffectedPass } from '../checks/affected/pass.mjs';
import { runAffected, gateDeadline } from '../../hooks/exit-gate/checks.mjs';
import { ownBase } from '../lib/branch-start.mjs';
import { isUnchecked } from '../lib/unchecked.mjs';
import { WORKSPACE } from './records/files.mjs';
import fs from 'node:fs';
import path from 'node:path';

export function remoteName(branch, config) {
  const w = config.worktree || {};
  const bare = w.branchPrefix && branch.startsWith(w.branchPrefix) ? branch.slice(w.branchPrefix.length) : branch;
  return `${w.remotePrefix || ''}${bare}`;
}

// Everything that stops a push, as plain sentences. Empty means the branch may go.
// The full check is asked for when fullCheckBeforePush is true, or when it is unset and the project's own file lists
// commands.fullCheck (the template's placeholder "npm test" does not count).
export function wantsFullCheck(config, layers = []) {
  if (config.fullCheckBeforePush === false) return false;
  if (config.fullCheckBeforePush === true) return true;
  const project = layers.find((l) => l.name === 'project')?.values || {};
  return !!project.commands?.fullCheck || (project.projects || []).some((p) => p.commands?.fullCheck);
}

// The file of the project's PR pipeline on HEAD, or null: a git host that opens PRs (gitHost.kind other than none, mode
// not branch-only) and a CI file in HEAD's tree.
const CI_PATHS = ['.github/workflows', 'bitbucket-pipelines.yml', '.gitlab-ci.yml', 'azure-pipelines.yml', 'Jenkinsfile'];
export function prPipeline(root, config) {
  const host = config.gitHost || {};
  if (!host.kind || host.kind === 'none' || host.mode === 'branch-only') return null;
  const files = (tryGit(['ls-tree', '-r', '--name-only', 'HEAD', '--', ...CI_PATHS], root) || '').split('\n').filter(Boolean);
  return files.find((f) => /\.ya?ml$|(^|\/)Jenkinsfile$/.test(f)) || null;
}

// Paths whose change the affected checks of one project do not cover: the workspace's own config (records/files.mjs
// WORKSPACE: nx.json, the root package.json and tsconfig, CI files), lockfiles, the plugin's config (it lists the
// checks) and build or test config anywhere.
const LOCKFILE = /^(pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?|\.npmrc|\.nvmrc|\.node-version|\.zero-friction\/config\.json)$/;
const BUILD_CONFIG = /(^|\/)(project\.json|ng-package\.json|tsconfig(\.[\w-]+)?\.json|(vite|vitest|webpack|rollup|jest|babel|eslint|playwright|cypress|tsup|esbuild|rspack)\.config\.[cm]?[jt]s|jest\.preset\.[cm]?js|\.babelrc|\.eslintrc(\.\w+)?|\.storybook\/main\.[cm]?[jt]s)$/;

// The files the branch changes in HEAD since its own start (committed only: the push sends HEAD).
export function branchFiles(root, config) {
  const from = ownBase(root, config);
  const out = from ? tryGit(['diff', '-z', '--name-only', '--no-renames', from, 'HEAD'], root) : null;
  return (out || '').split('\0').filter(Boolean);
}

// The changed files the affected checks do not cover, each with why: what the full check is still asked for.
export function widePaths(root, config, files) {
  const out = [];
  for (const f of files) {
    if (isUnchecked(config, f) && !LOCKFILE.test(f)) continue;
    if (WORKSPACE.test(f) || LOCKFILE.test(f)) out.push({ file: f, why: 'workspace config, lockfile or CI' });
    else if (BUILD_CONFIG.test(f)) out.push({ file: f, why: 'build or test config' });
    else if (f.endsWith('.md')) continue;
    else if (!fs.existsSync(path.join(root, f))) out.push({ file: f, why: 'deleted (what imports it is not among the changed files)' });
    else if (!affectedGroups(config, [f]).size) out.push({ file: f, why: 'its project lists no affected checks' });
  }
  return out;
}

// What the push verifies: { full, affected, why, pipeline?, files?, wide? }. full: the whole commands.fullCheck on
// HEAD's tree; affected: the affected checks of `files` on that tree, the PR pipeline running the rest.
export function pushVerification(root, config, layers = [], { files = null } = {}) {
  const setting = config.fullCheckBeforePush;
  if (setting === false) return { full: false, affected: false, why: 'fullCheckBeforePush is false' };
  if (setting === true) return { full: true, affected: false, why: 'fullCheckBeforePush is true' };
  if (!wantsFullCheck(config, layers) || !fullCheckItems(config).length) return { full: false, affected: false, why: 'the project file lists no commands.fullCheck' };
  const pipeline = prPipeline(root, config);
  if (!pipeline) return { full: true, affected: false, why: 'no PR pipeline runs the full suite after the push' };
  const changed = files || branchFiles(root, config);
  const wide = widePaths(root, config, changed);
  if (wide.length) return { full: true, affected: false, pipeline, wide, why: `the change reaches what the affected checks do not cover: ${wide.slice(0, 4).map((w) => `${w.file} (${w.why})`).join(', ')}${wide.length > 4 ? `, … (${wide.length})` : ''}` };
  return { full: false, affected: true, pipeline, files: checkedFiles(root, changed, config), why: `the PR pipeline (${pipeline}) runs the full suite` };
}

// The affected checks and tests of the branch's files on HEAD's tree: { ok, how, ran, tested?, problem? }. The tests
// run here too, because a session that left them for later met them failing in the pipeline on nearly every first
// push (19 of 22 failed runs, 2027-01), each a round trip of minutes. A full-check pass on that tree counts; so does a
// recorded affected pass (checks/affected/pass.mjs: the files whose checks passed, and apart from them those whose
// tests did; the exit gate records only the checks). Otherwise what the record lacks runs here, the checks with the
// same grouping as the exit gate and the tests the same way (affected.mjs runAffectedTests), on the files on disk,
// which must be HEAD's for the pass to stand for the push. The tests get at most 8 minutes (TEST_BUDGET), and no more
// than is left of the 9 the checks share (gateDeadline), so the push answers inside one Bash call; tests with no time
// left do not hold the push, since the pipeline runs them: they are named in `untested` with a note. A dry run runs
// the checks but only lists the tests (`untested`, note "dry run").
export function verifyAffected(root, config, files, { dryRun = false, testBudget = TEST_BUDGET } = {}) {
  const groups = affectedGroups(config, files);
  const tests = affectedGroups(config, files, 'affectedTests');
  if (!files.length || (!groups.size && !tests.size)) return { ok: true, how: 'none', ran: [] };
  const tree = tryGit(['rev-parse', 'HEAD^{tree}'], root);
  try { if (fullCheckStatus(root, config, { committed: true }).stamped) return { ok: true, how: 'full check', ran: [] }; } catch {}
  if (affectedPassed(root, tree, files) && affectedPassed(root, tree, files, { tests: true })) return { ok: true, how: 'recorded', ran: [] };
  // A pass recorded for this tree that covers some of the files: only the rest run.
  const kept = readAffectedPass(root);
  const same = kept && kept.tree === tree;
  const checked = new Set(same ? kept.files : []);
  const tested = new Set(same ? kept.tests : []);
  const todo = files.filter((f) => !checked.has(f));
  const todoTests = files.filter((f) => !tested.has(f));
  const dirty = (workingChanges(root) || []).flatMap((l) => l.slice(3).split(' -> ')).map((f) => f.replace(/^"(.*)"$/, '$1'))
    .filter((f) => !isUnchecked(config, f) && !f.endsWith('.md'));
  if (dirty.length) return { ok: false, how: 'dirty', ran: [], problem: `the affected checks run on the files on disk, and ${dirty.slice(0, 5).join(', ')}${dirty.length > 5 ? `, … (${dirty.length})` : ''} differ from HEAD, which is what the push sends: push once HEAD holds them or they are set aside` };
  const ran = [];
  const accepted = [];
  if (todo.length && affectedGroups(config, todo).size) {
    const run = runAffected({ root, config, files: todo });
    ran.push(...affectedGroups(config, todo).keys());
    accepted.push(...run.accepted);
    if (run.failures.length) return { ok: false, how: 'ran', ran, problem: `the affected checks failed on HEAD's tree:\n${run.failures.join('\n')}` };
    if (run.skipped.length) return { ok: false, how: 'ran', ran, problem: `the affected checks did not finish in time: ${run.skipped.join(', ')}; run them, or checks/full-check.mjs` };
  }
  // The checks passed: recorded now, so a failing test does not run them again on this tree.
  recordAffectedPass(root, files, tree);
  let testsRan = [];
  let untested = [];
  let note = '';
  const testGroups = todoTests.length ? affectedGroups(config, todoTests, 'affectedTests') : new Map();
  if (testGroups.size && dryRun) {
    untested = [...testGroups.keys()];
    note = `a dry run does not run the affected tests; the push would run ${untested.join(', ')}`;
  } else if (testGroups.size) {
    const total = Math.max(0, Math.min(testBudget, gateDeadline() - Date.now()));
    const t = runAffectedTests({ root, config, files: todoTests, each: total, total });
    testsRan = t.ran.filter((c) => !t.skipped.includes(c));
    ran.push(...testsRan);
    accepted.push(...t.accepted);
    if (t.failures.length) return { ok: false, how: 'ran', ran, tested: testsRan, problem: `the affected tests failed on HEAD's tree (the pipeline would fail the same way):\n${t.failures.join('\n')}` };
    if (t.skipped.length) {
      untested = t.skipped;
      const reason = (c) => t.why?.[c] || `did not finish within the push's ${Math.round(testBudget / 60000)} minutes`;
      note = `the affected tests did not run here (${untested.map((c) => `${c}: ${reason(c)}`).join('; ')}); the PR pipeline runs them`;
    }
  }
  // The tests' pass is recorded only when every one of them ran.
  if (!untested.length) recordAffectedPass(root, [], tree, { tests: files });
  const ids = accepted.map((a) => a.id).filter(Boolean);
  return { ok: true, how: ran.length ? 'ran' : 'recorded', ran, ...(testsRan.length ? { tested: testsRan } : {}), ...(ids.length ? { accepted: ids } : {}), ...(untested.length ? { untested, note } : {}) };
}

// One line for the report: what was verified before the push and what the pipeline runs.
export function describeVerified(plan, v) {
  if (!plan.affected) return '';
  const what = !v || v.how === 'none' ? 'no affected check reads the changed files'
    : v.how === 'full check' ? 'the full check passed on this tree'
      : v.how === 'recorded' ? 'the affected checks passed on this tree (recorded)'
        : `the affected ${!v.tested?.length ? 'checks' : v.tested.length === v.ran.length ? 'tests' : 'checks and tests'} ran on this tree: ${v.ran.join(', ')}`;
  return `${what}${v?.note ? ` (${v.note})` : ''}; ${plan.why}: watch it with pr-pipeline.mjs`;
}

// The open deliveries of this checkout that the branch carries. The delivery worktree of delivery/<id> holds no plan
// (it stays in the checkout the run started from), so for that branch the plan is looked for in every checkout.
export function branchDeliveries(root, config, branch) {
  const bare = String(branch || '').replace(/^delivery\//, '');
  const prefix = config.worktree?.branchPrefix || '';
  let here = [];
  try { here = listDeliveries(path.join(root, DELIVERIES)).filter((d) => [d.id, `${prefix}${d.id}`].includes(bare)); } catch {}
  if (here.length || !String(branch || '').startsWith('delivery/') || !validId(bare)) return here;
  try {
    const dir = deliveryDir(root, bare);
    return fs.existsSync(path.join(dir, 'plan.md')) ? [readDelivery(dir)] : [];
  } catch { return []; }
}

export function pushProblems(root, config, branch, { skipFullCheck = false, fullCheck = config.fullCheckBeforePush === true, wip = false, affected = null, verified = {}, squashing = false, dryRun = false } = {}) {
  const problems = [];
  const base = config.gitHost?.baseBranch || 'main';
  const def = (tryGit(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], root) || '').replace(/^origin\//, '');
  const remote = remoteName(branch, config);
  if (!branch || branch === 'HEAD') problems.push('no branch is checked out (detached HEAD)');
  else if ([base, def].filter(Boolean).includes(remote) || [base, def].filter(Boolean).includes(branch)) problems.push(`"${remote}" is the base branch; work reaches it only through a PR or the delivery integration`);
  if (remote !== branch && tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${remote}`], root)) problems.push(`a different local branch is already named "${remote}"; pushing would overwrite its remote copy`);
  // With deliveriesInGit the plan travels with the branch, so another machine can continue the delivery: the push
  // carries it, and only the PR is held until it is out (close-plan.mjs --check, delivering step 2).
  const plans = config.deliveriesInGit ? [] : trackedDeliveryFiles(root, config);
  if (plans.length) problems.push(`delivery plans are in git (${plans.slice(0, 3).join(', ')}): close-plan.mjs --check says how to take them out`);
  const single = squashing ? null : gateSingle(root, config);
  if (single) problems.push(single);
  const frozen = frozenChanges(root, config);
  if (frozen.length) problems.push(`frozen files changed (paths.frozen): ${frozen.join(', ')}; restore them, they belong to a released version`);
  // A consumer-facing entry of the migration buffer the release summary does not have yet (records.mjs).
  try { for (const i of records(root, config).items.filter((x) => x.kind === 'release summary' && x.status === 'missing')) problems.push(`${i.file}: ${i.why}`); } catch {}
  for (const g of reachedGates(root, config).filter((x) => !x.done)) problems.push(`gate ${describeGate(g)} is not done: run the step, ask the person, then checks/gates.mjs done ${g.name} --by "<who agreed>"`);
  if (!wip) for (const d of branchDeliveries(root, config, branch)) {
    try { const r = readiness(root, config, d.id, { dir: d.dir }); for (const i of r.items.filter((x) => x.status === 'missing')) problems.push(`delivery ${d.id} not ready: ${i.kind}: ${i.what} (ready.mjs ${d.id}; --wip for a work-in-progress push the person asked for)`); } catch {}
  }
  // The whole of commands.fullCheck passed on this tree, not a list of checks chosen by hand, or on an earlier tree of
  // the branch when only paths no check reads changed since (fullCheckStatus with the config). A work-in-progress push
  // the person asked for (to continue on another machine) skips it with --skip-full-check, said in the report.
  // The tree pushed is HEAD's (committed), never the uncommitted changes'. A pass recorded for staged changes counts
  // once the commit made from them is HEAD; the message names that, and never tells the agent to commit (a project
  // may hold commits for the person's yes).
  const s = !skipFullCheck && !wip && fullCheck && fullCheckItems(config).length ? fullCheckStatus(root, config, { committed: true }) : null;
  if (s && !s.stamped) {
    const changes = workingChanges(root);
    const untracked = untrackedNote(untrackedFiles(changes));
    const only = s.plan?.carried.length ? ` (it runs only ${s.plan.run.join(', ')}; ${s.plan.carried.join(', ')} carry over from the earlier pass)` : '';
    let pending = false;
    if (changes?.length) { try { pending = fullCheckStatus(root, config).stamped; } catch {} }
    const next = pending ? `it passed on the uncommitted changes, which HEAD does not hold yet: ${uncommittedNote(changes)}`
      : `run checks/full-check.mjs${only} once, on the staged or committed changes (a pass on staged changes counts for the commit made from them)`;
    problems.push(`the full check (commands.fullCheck) has not passed on this tree${untracked ? ` (${untracked})` : ''}: ${next}; for a work-in-progress push the person asked for, --skip-full-check, and say so`);
  }
  // With a PR pipeline (pushVerification), the affected checks of the branch's files on HEAD's tree; `verified` gets
  // what was found, for the report.
  if (affected && !skipFullCheck && !wip) {
    const v = verifyAffected(root, config, affected.files || [], { dryRun });
    Object.assign(verified, v);
    if (!v.ok) problems.push(`${v.problem}; for a work-in-progress push the person asked for, --skip-full-check, and say so`);
  }
  const mirror = mirrorDiff(root, config);
  if (mirror.length) problems.push(`${describeMirror(mirror)}; run mirror.mjs sync and commit`);
  return problems;
}

// The commit push.mjs last sent for a branch, kept in the repository's git config (branch.<branch>.zfPushed).
const pushedKey = (branch) => `branch.${branch}.zfPushed`;
export function lastPushed(root, branch) { return tryGit(['config', '--get', pushedKey(branch)], root) || null; }
export function recordPushed(root, branch, sha) { if (sha) tryGit(['config', pushedKey(branch), sha], root); }

// True when `branch` took in the commit `sha`: `sha` is in its history (a merge, a rebase onto it), or the branch
// itself stood on `sha` (its reflog: a reset or a pull onto the fetched remote, then an amend on top). A commit that
// only reached the tracking ref by a fetch, which the branch never stood on, is not taken in.
export function incorporated(root, branch, sha) {
  if (!sha) return false;
  if (tryGit(['merge-base', '--is-ancestor', sha, branch], root) !== null) return true;
  const log = tryGit(['log', '-g', '--format=%H', '-n', '200', `refs/heads/${branch}`], root) || '';
  return log.split('\n').includes(sha);
}

// The arguments of the plain git push, run without a shell so a branch name never reaches one.
// --force-with-lease with the expected value: the commit push.mjs itself last pushed for the branch, so a commit
// someone else put on the remote since (Nx Cloud's Self-Healing, a teammate) refuses the push even after a fetch
// moved the tracking ref onto it. With no such record, the tracking ref as fetched; a first push leases on "absent".
// The tracking ref is the lease too when this branch took it in (incorporated): another checkout of the same branch
// (a worktree on Windows and one in WSL) pushed it, and this one fetched it and built on it.
export function pushArgs(root, config, branch, force) {
  const remote = remoteName(branch, config);
  const tracked = force ? tryGit(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${remote}`], root) : null;
  const recorded = force ? lastPushed(root, branch) : null;
  const sha = force ? (recorded && tracked && recorded !== tracked && incorporated(root, branch, tracked) ? tracked : recorded || tracked) : null;
  return ['push', ...(force ? [`--force-with-lease=${remote}:${sha || ''}`] : []), '-u', 'origin', `${branch}:refs/heads/${remote}`];
}

// A value made only of these characters means the same to every shell, quoted or not: it goes in as it is.
const PLAIN = /^[\w@%+=:,./-]+$/;
const shown = (a) => (PLAIN.test(a) ? a : shellQuote(a));

// Fills {branch} and {remoteBranch} of the gitHost.push template. A plain value goes in as it is, wherever the
// placeholder sits. Any other value is quoted for the shell: bare ({branch}) it takes quotes, alone in quotes
// ("{branch}") it takes the place of those quotes; inside a longer quoted word ("{branch}:refs/heads/{remoteBranch}")
// it cannot be quoted safely, so the push is refused.
export function fillPushTemplate(template, values) {
  let out = ''; let quote = null; let opened = -1;
  for (let i = 0; i < template.length;) {
    const m = template.slice(i).match(/^\{(branch|remoteBranch)\}/);
    if (m) {
      const v = String(values[m[1]] ?? '');
      const plain = PLAIN.test(v);
      const end = i + m[0].length;
      if (!quote) out += plain ? v : shellQuote(v);
      else if (opened === out.length - 1 && template[end] === quote) {
        out = out.slice(0, -1) + (plain ? v : shellQuote(v));
        quote = null; i = end + 1; continue;
      } else if (plain) out += v;
      else throw new Error(`gitHost.push puts {${m[1]}} inside a longer quoted word, and its value "${v}" needs quotes of its own there: write the placeholder outside the quotes, or alone in them ("{${m[1]}}")`);
      i = end; continue;
    }
    const c = template[i];
    if (quote) { if (c === quote) quote = null; }
    else if (c === '"' || c === "'") { quote = c; opened = out.length; }
    out += c; i++;
  }
  return out;
}

// The command as shown (and, for gitHost.push, as run by the shell): each placeholder's value is quoted for the
// shell when it needs it, so a branch name with spaces or shell characters stays one argument and runs nothing.
export function pushCommand(root, config, branch, force) {
  const remote = remoteName(branch, config);
  if (config.gitHost?.push) return fillPushTemplate(config.gitHost.push, { branch, remoteBranch: remote }).replaceAll('{force}', force ? '--force' : '').replace(/\s+/g, ' ').trim();
  return ['git', ...pushArgs(root, config, branch, force)].map(shown).join(' ');
}

// Runs the push: the project's command through the shell, else git with its arguments. { ok, output }.
export function runPush(root, config, branch, force) {
  if (config.gitHost?.push) return sh(pushCommand(root, config, branch, force), root, 300000);
  const r = spawnCmd('git', pushArgs(root, config, branch, force), { cwd: root, env: withWslDistro(), encoding: 'utf8', timeout: 300000 });
  const output = `${r.stdout || ''}${r.stderr || ''}`;
  return { ok: r.status === 0, output: r.error ? `${output}\n${r.error.message}` : output };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json', 'force', 'dry-run', 'skip-full-check', 'wip', 'squash']);
  const { root, config, layers } = loadConfig();
  const branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], root) || '';
  // --squash: the branch's own commits joined into one before anything else is checked, so the checks read the
  // squashed HEAD (its tree is the same). A commit by another author waits for the person.
  let squashed = null;
  if (flags.squash && gateSingle(root, config)) {
    const { commits } = branchCommits(root, config);
    const foreign = foreignCommits(root, commits);
    if (foreign.length) { console.error(`Not squashed: ${foreign.length} commit(s) by another author (${foreign.slice(0, 3).map((c) => c.slice(0, 8)).join(', ')}). Ask the person before joining them.`); process.exit(1); }
    squashed = { commits: commits.length, published: published(root, commits) };
    if (!flags['dry-run']) {
      const r = spawnCmd(process.execPath, [`${PLUGIN_ROOT}/scripts/commits/commit.mjs`, 'squash'], { cwd: root, encoding: 'utf8', timeout: 300000 });
      if (r.status !== 0) { process.stderr.write(`${r.stdout || ''}${r.stderr || ''}`); console.error('Not pushed: the squash failed (above).'); process.exit(1); }
      if (!flags.json) process.stdout.write(r.stdout || '');
    }
    if (squashed.published) flags.force = true;
  }
  const plan = pushVerification(root, config, layers);
  const fullCheck = plan.full;
  const verified = {};
  const problems = pushProblems(root, config, branch, { skipFullCheck: !!flags['skip-full-check'], fullCheck, wip: !!flags.wip, affected: plan.affected ? plan : null, verified, squashing: !!squashed && !!flags['dry-run'], dryRun: !!flags['dry-run'] });
  let command = '';
  try { command = pushCommand(root, config, branch, !!flags.force); } catch (e) { problems.push(e.message); }
  // A pass carried over from an earlier tree is said in the report, so the person knows no check ran on this one.
  let carried = null;
  if (!problems.length && fullCheck && !flags['skip-full-check'] && !flags.wip && fullCheckItems(config).length) { try { carried = fullCheckStatus(root, config, { committed: true }).carried || null; } catch {} }
  // What the push verified, said in the report: the person knows which checks ran here and that the pipeline runs the
  // rest.
  const skipped = flags['skip-full-check'] || flags.wip;
  const said = !skipped && !problems.length ? describeVerified(plan, verified) : '';
  const shownVerified = skipped ? { mode: 'skipped', why: flags.wip ? '--wip' : '--skip-full-check' }
    : { mode: plan.affected ? 'affected' : plan.full ? 'full' : 'none', why: plan.why, ...(plan.pipeline ? { pipeline: plan.pipeline } : {}), ...(plan.wide ? { wide: plan.wide } : {}), ...(plan.affected && verified.how ? { how: verified.how, ran: verified.ran, ...(verified.tested ? { tested: verified.tested } : {}), ...(verified.untested ? { untested: verified.untested, note: verified.note } : {}) } : {}), ...(said ? { summary: said } : {}) };
  const result = { branch, remoteBranch: remoteName(branch, config), command, problems, verified: shownVerified, ...(carried ? { fullCheckCarried: carried } : {}), ...(squashed ? { squashed: { ...squashed, done: !flags['dry-run'] } } : {}) };
  if (carried && !flags.json) console.log(`Full check: ${describeCarried(carried)}.`);
  if (said && !flags.json) console.log(`Verified before the push: ${said}.`);
  if (problems.length) {
    console.log(flags.json ? JSON.stringify(result, null, 2) : `Not pushed:\n${problems.map((p) => `- ${p}`).join('\n')}`);
    process.exit(1);
  }
  if (flags['dry-run']) { console.log(flags.json ? JSON.stringify(result, null, 2) : `Would run: ${command}`); process.exit(0); }
  const r = runPush(root, config, branch, !!flags.force);
  if (r.ok) recordPushed(root, branch, tryGit(['rev-parse', 'HEAD'], root));
  const rejected = /\b(rejected|stale info|non-fast-forward|fetch first)\b/i.test(r.output);
  // With a PR pipeline, the next read of it also stops the runs of the branch's older commits (pr-pipeline.mjs).
  const next = r.ok && prPipeline(root, config) ? 'pr-pipeline.mjs --json: reads this commit\'s run and, once it exists, stops the runs of the branch\'s older commits' : '';
  const out = { ...result, pushed: r.ok, output: r.output.trim().split('\n').slice(-8).join('\n'), ...(rejected ? { remoteChanged: true } : {}), ...(next ? { next } : {}) };
  if (flags.json) console.log(JSON.stringify(out, null, 2));
  else {
    process.stdout.write(r.output);
    if (next) console.log(`Next: ${next}.`);
    if (!r.ok && rejected) console.error(`The remote ${out.remoteBranch} has commits this branch does not have. Fetch and look at them before anything else; do not force over them. When they come from another checkout of this branch (a worktree on Windows and one in WSL), build on them (reset onto or rebase over the fetched remote, then amend) and push again: the lease then takes the fetched commit.`);
    else if (!r.ok) console.error('The push failed; the output above says why (access, network, a server hook).');
  }
  process.exit(r.ok ? 0 : 3);
}
