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
// reads changed since (checks/full-check.mjs, lib/unchecked.mjs); the report says so (fullCheckCarried).
// Usage: push.mjs [--force] [--dry-run] [--json] [--skip-full-check] [--wip]
// Exit: 0 pushed (or would push), 1 refused by a check, 2 usage, 3 the push failed (the remote changed, no access).
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { tryGit, sh, shellQuote, spawnCmd } from '../lib/run.mjs';
import { trackedDeliveryFiles } from './close-plan.mjs';
import { gateSingle } from '../commits/commit.mjs';
import { frozenChanges, mirrorDiff, describeMirror } from '../lib/gates.mjs';
import { fullCheckItems, fullCheckStatus, describeCarried, workingChanges, untrackedFiles, untrackedNote } from '../checks/full-check.mjs';
import { reachedGates, describeGate } from '../checks/gates.mjs';
import { records } from './records.mjs';
import { readiness } from './ready.mjs';
import { listDeliveries, readDelivery, validId } from '../lib/delivery.mjs';
import { DELIVERIES, deliveryDir } from '../lib/config.mjs';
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

export function pushProblems(root, config, branch, { skipFullCheck = false, fullCheck = config.fullCheckBeforePush === true, wip = false } = {}) {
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
  const single = gateSingle(root, config);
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
  const s = !skipFullCheck && !wip && fullCheck && fullCheckItems(config).length ? fullCheckStatus(root, config) : null;
  if (s && !s.stamped) {
    const untracked = untrackedNote(untrackedFiles(workingChanges(root)));
    const only = s.plan?.carried.length ? ` (it runs only ${s.plan.run.join(', ')}; ${s.plan.carried.join(', ')} carry over from the earlier pass)` : '';
    problems.push(`the full check (commands.fullCheck) has not passed on this tree${untracked ? ` (${untracked})` : ''}: run checks/full-check.mjs${only}, commit what it fixes and run it again; for a work-in-progress push the person asked for, --skip-full-check, and say so`);
  }
  const mirror = mirrorDiff(root, config);
  if (mirror.length) problems.push(`${describeMirror(mirror)}; run mirror.mjs sync and commit`);
  return problems;
}

// The commit push.mjs last sent for a branch, kept in the repository's git config (branch.<branch>.zfPushed).
const pushedKey = (branch) => `branch.${branch}.zfPushed`;
export function lastPushed(root, branch) { return tryGit(['config', '--get', pushedKey(branch)], root) || null; }
export function recordPushed(root, branch, sha) { if (sha) tryGit(['config', pushedKey(branch), sha], root); }

// The arguments of the plain git push, run without a shell so a branch name never reaches one.
// --force-with-lease with the expected value: the commit push.mjs itself last pushed for the branch, so a commit
// someone else put on the remote since (Nx Cloud's Self-Healing, a teammate) refuses the push even after a fetch
// moved the tracking ref onto it. With no such record, the tracking ref as fetched; a first push leases on "absent".
export function pushArgs(root, config, branch, force) {
  const remote = remoteName(branch, config);
  const tracked = force ? tryGit(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${remote}`], root) : null;
  const sha = force ? lastPushed(root, branch) || tracked : null;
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
  const r = spawnCmd('git', pushArgs(root, config, branch, force), { cwd: root, encoding: 'utf8', timeout: 300000 });
  const output = `${r.stdout || ''}${r.stderr || ''}`;
  return { ok: r.status === 0, output: r.error ? `${output}\n${r.error.message}` : output };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json', 'force', 'dry-run', 'skip-full-check', 'wip']);
  const { root, config, layers } = loadConfig();
  const branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], root) || '';
  const fullCheck = wantsFullCheck(config, layers);
  const problems = pushProblems(root, config, branch, { skipFullCheck: !!flags['skip-full-check'], fullCheck, wip: !!flags.wip });
  let command = '';
  try { command = pushCommand(root, config, branch, !!flags.force); } catch (e) { problems.push(e.message); }
  // A pass carried over from an earlier tree is said in the report, so the person knows no check ran on this one.
  let carried = null;
  if (!problems.length && fullCheck && !flags['skip-full-check'] && !flags.wip && fullCheckItems(config).length) { try { carried = fullCheckStatus(root, config).carried || null; } catch {} }
  const result = { branch, remoteBranch: remoteName(branch, config), command, problems, ...(carried ? { fullCheckCarried: carried } : {}) };
  if (carried && !flags.json) console.log(`Full check: ${describeCarried(carried)}.`);
  if (problems.length) {
    console.log(flags.json ? JSON.stringify(result, null, 2) : `Not pushed:\n${problems.map((p) => `- ${p}`).join('\n')}`);
    process.exit(1);
  }
  if (flags['dry-run']) { console.log(flags.json ? JSON.stringify(result, null, 2) : `Would run: ${command}`); process.exit(0); }
  const r = runPush(root, config, branch, !!flags.force);
  if (r.ok) recordPushed(root, branch, tryGit(['rev-parse', 'HEAD'], root));
  const rejected = /\b(rejected|stale info|non-fast-forward|fetch first)\b/i.test(r.output);
  const out = { ...result, pushed: r.ok, output: r.output.trim().split('\n').slice(-8).join('\n'), ...(rejected ? { remoteChanged: true } : {}) };
  if (flags.json) console.log(JSON.stringify(out, null, 2));
  else {
    process.stdout.write(r.output);
    if (!r.ok && rejected) console.error(`The remote ${out.remoteBranch} has commits this branch does not have. Fetch and look at them before anything else; do not force over them.`);
    else if (!r.ok) console.error('The push failed; the output above says why (access, network, a server hook).');
  }
  process.exit(r.ok ? 0 : 3);
}
