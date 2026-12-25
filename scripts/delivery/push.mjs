#!/usr/bin/env node
// Pushes the current branch after the checks a branch must pass before it leaves the machine.
// The remote name is the branch without worktree.branchPrefix, with worktree.remotePrefix in front, so a worktree
// branch "DEV-1234" (or "worktree-DEV-1234") reaches the remote as "<remotePrefix>DEV-1234".
// gitHost.push, when set, is the project's own push command and runs in place of git push
// ({branch} the local branch, {remoteBranch} the name on the remote, {force} "--force" when asked).
// A branch that carries an open delivery (delivery/<id>, <id> or <branchPrefix><id>) goes only once ready.mjs finds
// nothing missing; a work-in-progress push the person asked for (to go on from another machine) passes --wip, which
// also skips the full check.
// Usage: push.mjs [--force] [--dry-run] [--json] [--skip-full-check] [--wip]
// Exit: 0 pushed (or would push), 1 refused by a check, 2 usage, 3 the push failed (the remote changed, no access).
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { tryGit, sh } from '../lib/run.mjs';
import { trackedDeliveryFiles } from './close-plan.mjs';
import { gateSingle } from '../commits/commit.mjs';
import { frozenChanges, mirrorDiff, describeMirror } from '../lib/gates.mjs';
import { fullCheckItems, fullCheckStatus } from '../checks/full-check.mjs';
import { reachedGates, describeGate } from '../checks/gates.mjs';
import { records } from './records.mjs';
import { readiness } from './ready.mjs';
import { listDeliveries } from '../lib/delivery.mjs';
import { DELIVERIES } from '../lib/config.mjs';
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

// The open deliveries of this checkout that the branch carries.
export function branchDeliveries(root, config, branch) {
  const bare = String(branch || '').replace(/^delivery\//, '');
  const prefix = config.worktree?.branchPrefix || '';
  try { return listDeliveries(path.join(root, DELIVERIES)).filter((d) => [d.id, `${prefix}${d.id}`].includes(bare)); } catch { return []; }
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
  // The whole of commands.fullCheck passed on this tree, not a list of checks chosen by hand. A work-in-progress push
  // the person asked for (to continue on another machine) skips it with --skip-full-check, said in the report.
  // A consumer-facing entry of the migration buffer the release summary does not have yet (records.mjs).
  try { for (const i of records(root, config).items.filter((x) => x.kind === 'release summary' && x.status === 'missing')) problems.push(`${i.file}: ${i.why}`); } catch {}
  for (const g of reachedGates(root, config).filter((x) => !x.done)) problems.push(`gate ${describeGate(g)} is not done: run the step, ask the person, then checks/gates.mjs done ${g.name} --by "<who agreed>"`);
  if (!wip) for (const d of branchDeliveries(root, config, branch)) {
    try { const r = readiness(root, config, d.id, { dir: d.dir }); for (const i of r.items.filter((x) => x.status === 'missing')) problems.push(`delivery ${d.id} not ready: ${i.kind}: ${i.what} (ready.mjs ${d.id}; --wip for a work-in-progress push the person asked for)`); } catch {}
  }
  if (!skipFullCheck && !wip && fullCheck && fullCheckItems(config).length && !fullCheckStatus(root).stamped) problems.push('the full check (commands.fullCheck) has not passed on this tree: run checks/full-check.mjs, commit what it fixes and run it again; for a work-in-progress push the person asked for, --skip-full-check, and say so');
  const mirror = mirrorDiff(root, config);
  if (mirror.length) problems.push(`${describeMirror(mirror)}; run mirror.mjs sync and commit`);
  return problems;
}

export function pushCommand(root, config, branch, force) {
  const remote = remoteName(branch, config);
  if (config.gitHost?.push) return config.gitHost.push.replaceAll('{branch}', branch).replaceAll('{remoteBranch}', remote).replaceAll('{force}', force ? '--force' : '').replace(/\s+/g, ' ').trim();
  // --force-with-lease with the expected value: refused when someone else pushed since our last fetch.
  const sha = force ? tryGit(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${remote}`], root) : null;
  const lease = force ? ` --force-with-lease=${remote}:${sha || ''}` : '';
  return `git push${lease} -u origin ${branch}:refs/heads/${remote}`;
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json', 'force', 'dry-run', 'skip-full-check', 'wip']);
  const { root, config, layers } = loadConfig();
  const branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], root) || '';
  const problems = pushProblems(root, config, branch, { skipFullCheck: !!flags['skip-full-check'], fullCheck: wantsFullCheck(config, layers), wip: !!flags.wip });
  const command = pushCommand(root, config, branch, !!flags.force);
  const result = { branch, remoteBranch: remoteName(branch, config), command, problems };
  if (problems.length) {
    console.log(flags.json ? JSON.stringify(result, null, 2) : `Not pushed:\n${problems.map((p) => `- ${p}`).join('\n')}`);
    process.exit(1);
  }
  if (flags['dry-run']) { console.log(flags.json ? JSON.stringify(result, null, 2) : `Would run: ${command}`); process.exit(0); }
  const r = sh(command, root, 300000);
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
