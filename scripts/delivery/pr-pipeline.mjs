#!/usr/bin/env node
// One read of the pipeline of a PR's head commit, for delivering step 4: whether it passed, failed or still runs,
// the failing steps with the command that reads each log, whether Nx Cloud's Self-Healing CI proposed a fix, and a
// warning when the logs of the jobs that passed show Nx Cloud refusing to write the cache (pr-pipeline/nx-cloud-logs.mjs).
// The session calls it again (a minute or two apart) while it is pending.
// It changes one thing by default, without asking (gitHost.stopSuperseded, true unless the project sets it false; a
// session once kept asking whether to stop an old run while it went on for over an hour): once the head commit has
// its own run, the runs of the same branch for older commits that are still going are stopped (superseded below), and
// the report names them. Only runs a push started in this repository: one someone ran by hand, a schedule, a custom
// pipeline or a run from a fork whose branch has the same name stays, and so does everything on the base branch,
// whose runs publish. --keep-older leaves them running for one read.
//
//   pr-pipeline.mjs [--branch <remote branch>] [--commit <sha>] [--pr <id>] [--keep-older] [--json]
//
// Host from gitHost.kind: github through the gh CLI (gh api: check runs and commit statuses of the commit, the PR's
// comments), bitbucket through bitbucket.mjs's REST client (the branch's pipelines for that commit, their steps, the
// commit's build statuses, the PR's comments). The branch defaults to HEAD's name on the remote (push.mjs
// remoteName: worktree.branchPrefix off, worktree.remotePrefix on), never the upstream, which in a worktree made from
// origin/main is main; the commit to HEAD, because a green run of an older commit
// proves nothing.
// Self-Healing: Nx Cloud's own comment on the PR, newest first. On GitHub only the app's bot counts (user.type "Bot"
// and login "nx-cloud[bot]": a person cannot take that login). Bitbucket has no identity a script can verify (a
// display name is anyone's to pick), so a fix id read there is `unverified`: the session confirms it through the
// workspace's Nx MCP (ci_information) or the nx-cloud CLI before applying it. When the comment carries an
// `apply-locally` command, the fix id is read from it (letters, digits, - and _ only) and the command to run is built
// here, never copied from the comment; a comment older than the run is reported as stale. Without an id, the
// workspace's Nx MCP (ci_information) is the reader. `nxCloud` says whether nx.json connects the workspace.
// Bitbucket Pipelines posts one build status per pipeline on the commit, so after a green rerun the red one of the
// earlier run is still there: only the newest status of each key is read, and of Pipelines' own statuses ("Pipeline
// #N for <branch>", or a link to a pipeline's results) only those of the newest pipeline.
// Exit 0 passed; 1 failed; 3 still running, no run for this commit yet, or the host did not answer in time (gh 60 s,
// Bitbucket 30 s a call: read again); 2 usage, another host, no credentials.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { tryGit } from '../lib/run.mjs';
import { client as bitbucketClient, repoOf as bitbucketRepo } from './bitbucket.mjs';
import { remoteName } from './push.mjs';
import { nxCloudConnected } from '../checks/cache-flags.mjs';
import { nxCloudWrite, nxCloudWriteLines } from './pr-pipeline/nx-cloud-logs.mjs';

const FIX_ID = /\bnx(?:-cloud)?\s+apply-locally\s+([A-Za-z0-9_-]{3,64})(?![A-Za-z0-9_-])/;
const NX_CLOUD_AUTHOR = /nx[\s-]?cloud/i;

// Whether a comment is Nx Cloud's: on GitHub (`type` given) the bot account itself; elsewhere (Bitbucket) a display
// name that reads as Nx Cloud, which proves nothing, so what it carries is marked unverified.
export function fromNxCloud(c) {
  if (c && c.type !== undefined) return c.type === 'Bot' && c.author === 'nx-cloud[bot]';
  return NX_CLOUD_AUTHOR.test(c?.author || '');
}

// The newest Nx Cloud comment on the PR and the fix id it carries. comments: [{ author, type?, text, updated }]
// (type: GitHub's user.type).
export function selfHealing(comments, { since = '' } = {}) {
  const mine = (comments || []).filter(fromNxCloud).sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
  const c = mine.find((x) => /self[\s-]?heal|apply-locally|fix-ci|suggest/i.test(x.text || ''));
  if (!c) return { available: false, comment: false };
  const id = ((c.text || '').match(FIX_ID) || [])[1] || '';
  const stale = !!(since && c.updated && String(c.updated) < String(since));
  const unverified = c.type === undefined;
  return { available: !!id && !stale, comment: true, id, stale, updated: c.updated || '', ...(id ? { command: `npx nx-cloud apply-locally ${id}` } : {}), ...(id && unverified ? { unverified: true } : {}) };
}

// Whether nx.json connects the workspace to Nx Cloud (checks/cache-flags.mjs).
export { nxCloudConnected };

// pending wins while anything still runs (failing ones are listed already, so their logs can be read); then failed.
export function overall(items) {
  if (!items.length) return 'none';
  if (items.some((i) => i.state === 'pending')) return 'pending';
  return items.some((i) => i.state === 'failed') ? 'failed' : 'passed';
}

// GitHub: owner/repo from the origin remote.
export function githubRepo(url) {
  const m = String(url || '').trim().match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

const GH_DONE_BAD = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale']);
const GH_PUSH_EVENTS = new Set(['push', 'pull_request', 'pull_request_target']);

// GitHub Actions runs of the branch that the head commit's runs replace: not completed, for another commit, started by
// a push or a PR update (not workflow_dispatch, a schedule or a rerun someone asked for under another event), of
// this repository's own branch (a fork's PR whose branch has the same name lists under the same branch name, with the
// fork as head_repository), and of a workflow that already has a run for the head commit, created before that run.
// runs: the API's workflow_runs; repo: owner/name, compared without case.
export function supersededGithub(runs, head, repo = '') {
  const own = (r) => !repo || String(r.head_repository?.full_name || '').toLowerCase() === String(repo).toLowerCase();
  runs = (runs || []).filter(own);
  const mine = new Map();
  for (const r of runs || []) if (sameCommit(r.head_sha, head)) {
    const k = r.workflow_id ?? r.name;
    if (!mine.has(k) || String(r.created_at) < String(mine.get(k))) mine.set(k, r.created_at || '');
  }
  return (runs || []).filter((r) => r.status !== 'completed' && !sameCommit(r.head_sha, head) && GH_PUSH_EVENTS.has(r.event)
    && mine.has(r.workflow_id ?? r.name) && String(r.created_at || '') < String(mine.get(r.workflow_id ?? r.name)));
}

// Cancels the superseded runs (POST /repos/{o}/{r}/actions/runs/{id}/cancel, 202; Actions write on a fine-grained
// token; docs.github.com/en/rest/actions/workflow-runs, read 2026-12-31). { stopped, stopFailed }.
export async function stopGithub({ repo, branch, commit, gh }) {
  const runs = (await gh(['api', `repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=50`]))?.workflow_runs || [];
  const stopped = []; const stopFailed = [];
  for (const r of supersededGithub(runs, commit, repo)) {
    try { await gh(['api', '-X', 'POST', `repos/${repo}/actions/runs/${r.id}/cancel`]); stopped.push({ number: r.run_number, name: r.name || '', commit: r.head_sha || '', id: r.id }); }
    catch (e) { stopFailed.push({ number: r.run_number, name: r.name || '', commit: r.head_sha || '', why: e.message }); }
  }
  return { stopped, stopFailed };
}

export async function readGithub({ repo, commit, pr = '', gh }) {
  const runs = (await gh(['api', `repos/${repo}/commits/${commit}/check-runs?per_page=100`]))?.check_runs || [];
  const status = (await gh(['api', `repos/${repo}/commits/${commit}/status`])) || {};
  const items = [];
  let since = '';
  for (const r of runs) {
    const state = r.status !== 'completed' ? 'pending' : GH_DONE_BAD.has(r.conclusion) ? 'failed' : 'passed';
    if (r.started_at && (!since || r.started_at < since)) since = r.started_at;
    const run = String(r.details_url || r.html_url || '').match(/\/actions\/runs\/(\d+)/);
    items.push({ name: r.name, state, result: r.conclusion || r.status, url: r.details_url || r.html_url || '', ...(state === 'failed' && run ? { log: `gh run view ${run[1]} --log-failed` } : {}) });
  }
  for (const s of status.statuses || []) items.push({ name: s.context, state: s.state === 'pending' ? 'pending' : s.state === 'success' ? 'passed' : 'failed', result: s.state, url: s.target_url || '' });
  let number = pr;
  if (!number) { const prs = (await gh(['api', `repos/${repo}/commits/${commit}/pulls`])) || []; number = prs[0]?.number || ''; }
  // Every page of the PR's comments (oldest first, 100 a page): on a long PR the newest Nx Cloud comment is past the
  // first one. At most 20 pages.
  const raw = [];
  for (let page = 1; number && page <= 20; page++) {
    const got = (await gh(['api', `repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`])) || [];
    raw.push(...got);
    if (got.length < 100) break;
  }
  const comments = raw.map((c) => ({ author: c.user?.login || '', type: c.user?.type || '', text: c.body || '', updated: c.updated_at || c.created_at || '' }));
  return { items, since, pr: number ? String(number) : '', comments };
}

const BB_BAD = new Set(['FAILED', 'ERROR', 'STOPPED', 'EXPIRED']);

// The number of the pipeline a build status belongs to, when Bitbucket Pipelines posted it ("Pipeline #12 for DEV-1",
// or a link to .../pipelines/results/12 or #!/results/12), else null.
export function pipelineOf(s) {
  const m = String(s?.name || '').match(/^Pipeline #(\d+)\b/i) || String(s?.url || '').match(/\/pipelines\/results\/(\d+)\b|#!\/results\/(\d+)\b/);
  return m ? Number(m[1] || m[2]) : null;
}

// Build statuses as they stand now: the newest of each key, and of Pipelines' own only the newest pipeline's (an older
// run's FAILED stays on the commit after a green rerun).
export function latestStatuses(list) {
  const byKey = new Map();
  for (const s of list || []) {
    const k = s.key || s.name || s.url;
    const old = byKey.get(k);
    if (!old || String(s.updated || '') >= String(old.updated || '')) byKey.set(k, s);
  }
  const kept = [...byKey.values()];
  const newest = Math.max(-1, ...kept.map(pipelineOf).filter((n) => n !== null));
  return kept.filter((s) => { const n = pipelineOf(s); return n === null || n === newest; });
}
function sameCommit(a, b) { return !!a && !!b && (a.startsWith(b) || b.startsWith(a)); }

// Bitbucket pipelines of the branch that the head commit's run replaces: not COMPLETED (pending, running or paused),
// for another commit, started by a push (or with no trigger said), not a custom pipeline, and created before the head
// commit's run, which must exist. pipelines: bitbucket.mjs's list, newest first. The list is the repository's own
// (GET /repositories/<workspace>/<repo>/pipelines): Bitbucket runs a fork's pipelines in the fork, so no same-repository
// check is needed here.
export function superseded(pipelines, head) {
  const own = (pipelines || []).filter((p) => sameCommit(p.commit, head));
  if (!own.length) return [];
  const since = own.map((p) => String(p.created || '')).sort()[0];
  return pipelines.filter((p) => p.state !== 'COMPLETED' && p.commit && !sameCommit(p.commit, head) && !['manual', 'schedule'].includes(p.trigger)
    && p.selector !== 'custom' && String(p.created || '') < since);
}

export async function readBitbucket({ bb, branch, commit, pr = '', stopOlder = false }) {
  const all = await bb.pipelines(branch, 10);
  const runs = all.filter((p) => sameCommit(p.commit, commit));
  const stopped = []; const stopFailed = [];
  if (stopOlder) for (const p of superseded(all, commit)) {
    try { const r = await bb.stop(p.uuid); if (r.stopped) stopped.push({ number: p.number, commit: p.commit, uuid: p.uuid }); }
    catch (e) { stopFailed.push({ number: p.number, commit: p.commit, why: e.message }); }
  }
  const items = [];
  let since = '';
  const run = runs[0];
  if (run) {
    since = run.created || '';
    const steps = await bb.steps(run.uuid);
    for (const s of steps) {
      const state = s.state !== 'COMPLETED' ? 'pending' : BB_BAD.has(s.result) ? 'failed' : 'passed';
      items.push({ name: s.name, state, result: s.result || s.state, pipeline: run.number, ...(state === 'failed' ? { log: `bitbucket.mjs log ${run.uuid} ${s.uuid}` } : {}) });
    }
    if (!steps.length) items.push({ name: `pipeline ${run.number}`, state: run.state !== 'COMPLETED' ? 'pending' : BB_BAD.has(run.result) ? 'failed' : 'passed', result: run.result || run.state, pipeline: run.number });
  }
  for (const s of latestStatuses(await bb.statuses(commit))) items.push({ name: s.name, state: s.state === 'INPROGRESS' ? 'pending' : s.state === 'SUCCESSFUL' ? 'passed' : 'failed', result: s.state, url: s.url });
  let id = pr;
  if (!id) id = (await bb.findPr(branch))[0]?.id || '';
  const comments = id ? await bb.comments(id) : [];
  return { items, since, pr: id ? String(id) : '', comments, pipeline: run ? { number: run.number, uuid: run.uuid } : null, stopped, stopFailed };
}

// Whether older runs of `branch` may be stopped: never on the base branch (its runs publish), nor when the project
// turned it off (gitHost.stopSuperseded false) or this read was asked not to (--keep-older).
export function stopsOlder(config, branch, keepOlder = false) {
  const base = config.gitHost?.baseBranch || 'main';
  if (config.gitHost?.stopSuperseded === false) return false;
  return !keepOlder && !!branch && ![base, 'main', 'master'].includes(branch);
}

// The name the branch has on the remote: push.mjs's remoteName (worktree.branchPrefix off, worktree.remotePrefix on),
// which is where push.mjs sends it. Not the upstream: a worktree made from origin/main tracks main, whose pipeline is
// not the PR's. Detached HEAD: none (pass --branch).
export function remoteBranch(root, config) {
  const b = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], root);
  return b && b !== 'HEAD' ? remoteName(b, config) : '';
}

export async function prPipeline(root, config, { host = config.gitHost?.kind, branch = '', commit = '', pr = '', gh, bb, keepOlder = false, readLog = null } = {}) {
  branch = branch || remoteBranch(root, config);
  commit = commit || tryGit(['rev-parse', 'HEAD'], root) || '';
  if (!branch || !commit) throw Object.assign(new Error('No branch or commit: pass --branch and --commit.'), { usage: true });
  let read;
  if (host === 'github') {
    const repo = githubRepo(tryGit(['remote', 'get-url', 'origin'], root));
    if (!repo) throw Object.assign(new Error('origin is not on github.com.'), { usage: true });
    const g = gh || ghCli(root);
    read = await readGithub({ repo, commit, pr, gh: g });
    if (stopsOlder(config, branch, keepOlder)) {
      try { Object.assign(read, await stopGithub({ repo, branch, commit, gh: g })); } catch (e) { read.stopFailed = [{ number: null, why: e.message }]; }
    }
  } else if (host === 'bitbucket') {
    const where = bitbucketRepo(root);
    const c = bb || (where && bitbucketClient(where));
    if (!c) throw Object.assign(new Error(where ? 'No Bitbucket credentials: the git host token and account email in /plugin configure.' : 'origin is not on bitbucket.org.'), { usage: true });
    read = await readBitbucket({ bb: c, branch, commit, pr, stopOlder: stopsOlder(config, branch, keepOlder) });
  } else throw Object.assign(new Error(`gitHost.kind is ${host || 'none'}: read the pipeline with the host's own tools (delivering/references).`), { usage: true });
  const state = overall(read.items);
  return {
    host, branch, commit, pr: read.pr, state,
    failing: read.items.filter((i) => i.state === 'failed'),
    running: read.items.filter((i) => i.state === 'pending').map((i) => i.name),
    checks: read.items.length,
    ...(read.pipeline ? { pipeline: read.pipeline } : {}),
    ...(read.stopped?.length ? { stopped: read.stopped } : {}),
    ...(read.stopFailed?.length ? { stopFailed: read.stopFailed } : {}),
    nxCloud: nxCloudConnected(root),
    selfHealing: selfHealing(read.comments, { since: read.since }),
    ...(await nxCloudWrite(root, { host, state, items: read.items, pipeline: read.pipeline, gh, bb, readLog })),
  };
}

// How long one gh call may take before the read counts as not done (exit 3, read again).
const GH_TIMEOUT_MS = 60000;

function ghCli(cwd) {
  return async (args) => {
    const r = spawnSync('gh', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: GH_TIMEOUT_MS });
    if (r.error?.code === 'ETIMEDOUT') throw Object.assign(new Error(`gh ${args.slice(0, 2).join(' ')} did not answer within ${GH_TIMEOUT_MS / 1000} seconds; read again later.`), { timeout: true });
    if (r.error) throw Object.assign(new Error(`gh not found (${r.error.code || r.error.message}); install the GitHub CLI and run gh auth login.`), { usage: true });
    if (r.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${(r.stderr || '').trim().split('\n')[0]}`);
    return r.stdout ? JSON.parse(r.stdout) : null;
  };
}

export function describe(r) {
  const lines = [`${r.host} ${r.branch} @ ${r.commit.slice(0, 8)}${r.pr ? ` (PR ${r.pr})` : ''}: ${r.state === 'none' ? 'no run for this commit yet' : r.state}${r.checks ? ` (${r.checks} check(s))` : ''}`];
  for (const f of r.failing) lines.push(`- failed: ${f.name}${f.result ? ` (${f.result})` : ''}${f.log ? `; log: ${f.log}` : f.url ? ` ${f.url}` : ''}`);
  if (r.running.length) lines.push(`- running: ${r.running.join(', ')}`);
  const run = (x) => `${x.name ? `${x.name} ` : ''}${x.number != null ? `#${x.number}` : 'run'}${x.commit ? ` (${x.commit.slice(0, 8)})` : ''}`;
  for (const x of r.stopped || []) lines.push(`- stopped ${run(x)}: an older commit's run, replaced by this commit's`);
  for (const x of r.stopFailed || []) lines.push(`- could not stop ${run(x)}, an older commit's run: ${x.why}; it runs on (a limitation, said once in the report)`);
  const s = r.selfHealing;
  if (s.available && s.unverified) lines.push(`- Self-Healing fix id ${s.id} read from a comment signed "Nx Cloud", which the host cannot verify: confirm it with the Nx MCP (ci_information) or the nx-cloud CLI before running ${s.command}`);
  else if (s.available) lines.push(`- Self-Healing fix proposed: ${s.command} (read its diff before keeping it)`);
  else if (s.comment && s.stale) lines.push('- Nx Cloud comment older than this run: wait for the new one');
  else if (s.comment) lines.push('- Nx Cloud commented without a fix id: read it with the Nx MCP (ci_information)');
  else if (r.nxCloud && r.state === 'failed') lines.push('- Nx Cloud is connected and no Self-Healing comment yet: read again in a minute or two, or ask the Nx MCP (ci_information)');
  lines.push(...nxCloudWriteLines(r));
  return lines.join('\n');
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json', 'keep-older']);
  const { root, config } = loadConfig();
  try {
    const r = await prPipeline(root, config, { branch: flags.branch || '', commit: flags.commit || '', pr: flags.pr || '', keepOlder: !!flags['keep-older'] });
    console.log(flags.json ? JSON.stringify(r, null, 2) : describe(r));
    process.exit(r.state === 'passed' ? 0 : r.state === 'failed' ? 1 : 3);
  } catch (e) { console.error(e.message); process.exit(e.usage ? 2 : e.timeout ? 3 : 1); }
}
