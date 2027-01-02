import test from 'node:test';
import assert from 'node:assert/strict';
import { repo, git } from './helpers.mjs';
import { client, triggerOf, logTail, SCOPES } from '../../scripts/delivery/bitbucket.mjs';
import { prPipeline, superseded, supersededGithub, stopsOlder, describe } from '../../scripts/delivery/pr-pipeline.mjs';

// The default (gitHost.stopSuperseded, 2026-12-31): a new push replaces the runs of the branch's older commits, and
// they are stopped without asking. A session on acme-design asked three times while pipeline 239 ran on for over an hour.

const env = { ZF_API_USER: 'u@x', ZF_GIT_HOST_TOKEN: 'tok' };
const B = 'https://api.bitbucket.org/2.0/repositories/acme/ui';
// A fake Bitbucket: answers by path (POST to stopPipeline with 204 and no body), records each call.
const fakeBitbucket = (routes, { stopStatus = 204 } = {}) => {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, method: init.method });
    const p = url.replace(B, '');
    if (p.endsWith('/stopPipeline')) return { ok: stopStatus < 400, status: stopStatus, text: async () => (stopStatus < 400 ? '' : JSON.stringify({ error: { message: stopStatus === 403 ? 'Token is missing scope write:pipeline:bitbucket' : 'already completed' } })) };
    const hit = Object.entries(routes).find(([k]) => p.startsWith(k));
    return { ok: true, status: 200, text: async () => JSON.stringify(hit ? hit[1] : {}) };
  };
  return { f, calls };
};
const pipe = (uuid, n, hash, state, created, extra = {}) => ({ uuid, build_number: n, state: { name: state, ...(state === 'COMPLETED' ? { result: { name: 'SUCCESSFUL' } } : {}) }, target: { commit: { hash }, selector: { type: extra.selector || 'pull-requests' } }, trigger: { type: extra.trigger || 'pipeline_trigger_push' }, created_on: created });

function bitbucketRepo() {
  const root = repo({ gitHost: { kind: 'bitbucket', baseBranch: 'master' } });
  git(root, 'remote', 'add', 'origin', 'git@bitbucket.org:acme/ui.git');
  return { root, head: git(root, 'rev-parse', 'HEAD') };
}

test('Bitbucket: once the head commit has its run, the older commits\' runs still going are stopped, and only those', async () => {
  const { root, head } = bitbucketRepo();
  const { f, calls } = fakeBitbucket({
    '/pipelines?target.branch=ACME-100': { values: [
      pipe('{240}', 240, head, 'IN_PROGRESS', '2026-12-31T00:50:37Z'),
      pipe('{239}', 239, 'c52c54d5aaaa', 'IN_PROGRESS', '2026-12-31T00:31:26Z'),
      pipe('{238}', 238, 'b069ac05bbbb', 'COMPLETED', '2026-12-30T23:54:10Z'),
      pipe('{237}', 237, 'aaaa1111cccc', 'PENDING', '2026-12-30T23:20:00Z', { trigger: 'pipeline_trigger_manual' }),
      pipe('{236}', 236, 'dddd2222eeee', 'IN_PROGRESS', '2026-12-30T22:11:00Z', { selector: 'custom' }),
    ] },
    '/pipelines/%7B240%7D/steps': { values: [{ uuid: '{s}', name: 'Verificação', state: { name: 'IN_PROGRESS' } }] },
    '/pullrequests/90/comments': { values: [] },
  });
  const r = await prPipeline(root, { gitHost: { kind: 'bitbucket', baseBranch: 'master' } }, { branch: 'ACME-100', pr: '90', bb: client({ workspace: 'acme', repo: 'ui' }, env, f) });
  const posts = calls.filter((c) => c.method === 'POST');
  assert.deepEqual(posts.map((c) => c.url), [`${B}/pipelines/%7B239%7D/stopPipeline`], 'the older push run only: not the head, a finished one, a manual or a custom one');
  assert.deepEqual(r.stopped, [{ number: 239, commit: 'c52c54d5aaaa', uuid: '{239}' }]);
  assert.equal(r.state, 'pending');
  assert.match(describe(r), /- stopped #239 \(c52c54d5\): an older commit's run, replaced by this commit's/);
});

test('Bitbucket: nothing is stopped before the head commit has its own run, on the base branch, or with --keep-older', async () => {
  const { root, head } = bitbucketRepo();
  const routes = (list) => ({ '/pipelines?': { values: list }, '/pullrequests/90/comments': { values: [] } });
  const older = pipe('{239}', 239, 'c52c54d5aaaa', 'IN_PROGRESS', '2026-12-31T00:31:26Z');
  const config = { gitHost: { kind: 'bitbucket', baseBranch: 'master' } };
  const notYet = fakeBitbucket(routes([older]));
  const a = await prPipeline(root, config, { branch: 'ACME-100', pr: '90', bb: client({ workspace: 'acme', repo: 'ui' }, env, notYet.f) });
  assert.equal(a.state, 'none');
  assert.ok(notYet.calls.every((c) => c.method === 'GET'), 'the new run does not exist yet: the old one is all there is');
  for (const [branch, keepOlder] of [['master', false], ['ACME-100', true]]) {
    const x = fakeBitbucket({ ...routes([pipe('{240}', 240, head, 'IN_PROGRESS', '2026-12-31T00:50:37Z'), older]), '/pipelines/%7B240%7D/steps': { values: [] } });
    await prPipeline(root, config, { branch, pr: '90', keepOlder, bb: client({ workspace: 'acme', repo: 'ui' }, env, x.f) });
    assert.ok(x.calls.every((c) => c.method === 'GET'), `${branch} keepOlder=${keepOlder}`);
  }
  assert.equal(stopsOlder(config, 'master'), false);
  assert.equal(stopsOlder(config, 'main'), false);
  assert.equal(stopsOlder(config, 'ACME-100'), true);
});

test('Bitbucket: a stop the token may not make is reported as a limitation, once per read, and the read goes on', async () => {
  const { root, head } = bitbucketRepo();
  const { f } = fakeBitbucket({
    '/pipelines?': { values: [pipe('{240}', 240, head, 'COMPLETED', '2026-12-31T00:50:37Z'), pipe('{239}', 239, 'c52c54d5aaaa', 'IN_PROGRESS', '2026-12-31T00:31:26Z')] },
    '/pipelines/%7B240%7D/steps': { values: [{ uuid: '{s}', name: 'Verificação', state: { name: 'COMPLETED', result: { name: 'SUCCESSFUL' } } }] },
    '/pullrequests/90/comments': { values: [] },
  }, { stopStatus: 403 });
  const r = await prPipeline(root, { gitHost: { kind: 'bitbucket', baseBranch: 'master' } }, { branch: 'ACME-100', pr: '90', bb: client({ workspace: 'acme', repo: 'ui' }, env, f) });
  assert.equal(r.state, 'passed');
  assert.equal(r.stopped, undefined);
  assert.equal(r.stopFailed.length, 1);
  assert.match(describe(r), /could not stop #239 \(c52c54d5\), an older commit's run: Bitbucket answered HTTP 403: Token is missing scope write:pipeline:bitbucket; it runs on \(a limitation, said once in the report\)/);
});

test('Bitbucket client: stop posts to stopPipeline, a finished pipeline (400) is no error, triggers are read', async () => {
  const done = fakeBitbucket({}, { stopStatus: 400 });
  assert.deepEqual(await client({ workspace: 'acme', repo: 'ui' }, env, done.f).stop('{9}'), { stopped: false, finished: true });
  assert.equal(done.calls[0].url, `${B}/pipelines/%7B9%7D/stopPipeline`);
  assert.equal(triggerOf({ trigger: { type: 'pipeline_trigger_push' } }), 'push');
  assert.equal(triggerOf({ trigger: { name: 'MANUAL' } }), 'manual');
  assert.equal(triggerOf({}), '');
  assert.deepEqual(SCOPES.stop, ['write:pipeline:bitbucket']);
  const list = [{ commit: 'new', state: 'PENDING', created: '2', trigger: 'push' }, { commit: 'old', state: 'IN_PROGRESS', created: '1', trigger: '' }, { commit: 'later', state: 'IN_PROGRESS', created: '3', trigger: 'push' }];
  assert.deepEqual(superseded(list, 'new').map((p) => p.commit), ['old'], 'a run created after the head\'s (a newer push meanwhile) is not this read\'s to stop');
});

test('GitHub: runs of the branch for older commits are cancelled once the same workflow has a run for the head', async () => {
  const asked = [];
  const own = { head_repository: { full_name: 'o/r' } };
  const runs = [
    { id: 11, run_number: 41, name: 'CI', workflow_id: 1, head_sha: 'abc', status: 'in_progress', event: 'pull_request', created_at: '2026-12-31T10:00:00Z', ...own },
    { id: 10, run_number: 40, name: 'CI', workflow_id: 1, head_sha: 'old1', status: 'in_progress', event: 'pull_request', created_at: '2026-12-31T09:00:00Z', ...own },
    { id: 9, run_number: 39, name: 'CI', workflow_id: 1, head_sha: 'old2', status: 'completed', event: 'pull_request', created_at: '2026-12-31T08:00:00Z', ...own },
    { id: 8, run_number: 5, name: 'Deploy preview', workflow_id: 2, head_sha: 'old1', status: 'queued', event: 'pull_request', created_at: '2026-12-31T09:00:00Z', ...own },
    { id: 7, run_number: 3, name: 'CI', workflow_id: 1, head_sha: 'old3', status: 'queued', event: 'workflow_dispatch', created_at: '2026-12-31T09:30:00Z', ...own },
    // A fork's PR whose branch is also called feat: listed under the same branch name, never this read's to stop.
    { id: 6, run_number: 38, name: 'CI', workflow_id: 1, head_sha: 'fork1', status: 'in_progress', event: 'pull_request', created_at: '2026-12-31T09:10:00Z', head_repository: { full_name: 'someone/r' } },
  ];
  assert.deepEqual(supersededGithub(runs, 'abc', 'o/r').map((r) => r.id), [10], 'not the head, a finished run, a workflow the head has no run of yet, a run started by hand, or a fork\'s run');
  const answers = {
    'repos/o/r/commits/abc/check-runs?per_page=100': { check_runs: [{ name: 'CI', status: 'in_progress' }] },
    'repos/o/r/commits/abc/status': { statuses: [] },
    'repos/o/r/commits/abc/pulls': [{ number: 7 }],
    'repos/o/r/issues/7/comments?per_page=100&page=1': [],
    'repos/o/r/actions/runs?branch=feat&per_page=50': { workflow_runs: runs },
  };
  const gh = async (args) => { asked.push(args.join(' ')); return args.includes('POST') ? {} : answers[args[1]]; };
  const root = repo({});
  git(root, 'remote', 'add', 'origin', 'git@github.com:o/r.git');
  const r = await prPipeline(root, { gitHost: { kind: 'github', baseBranch: 'main' } }, { branch: 'feat', commit: 'abc', gh });
  assert.ok(asked.includes('api -X POST repos/o/r/actions/runs/10/cancel'));
  assert.equal(asked.filter((a) => a.includes('cancel')).length, 1);
  assert.deepEqual(r.stopped, [{ number: 40, name: 'CI', commit: 'old1', id: 10 }]);
  assert.match(describe(r), /- stopped CI #40 \(old1\)/);
});

test('gitHost.stopSuperseded false leaves the older runs alone; unset, they are stopped', () => {
  assert.equal(stopsOlder({ gitHost: { baseBranch: 'main', stopSuperseded: false } }, 'feat'), false);
  assert.equal(stopsOlder({ gitHost: { baseBranch: 'main' } }, 'feat'), true);
  assert.equal(stopsOlder({ gitHost: { baseBranch: 'main', stopSuperseded: true } }, 'feat', true), false, '--keep-older');
});

test('bitbucket.mjs tail: the last lines of a step log the MCP saved as JSON, without colour codes', () => {
  const saved = JSON.stringify({ data: 'install\r\nprogress 10%\rprogress 90%\n\u001b[31m NX \u001b[0m 0 Failed Tasks\n\n' });
  assert.equal(logTail(saved, 2), 'progress 90%\n NX  0 Failed Tasks');
  assert.equal(logTail('a\nb\nc', 2), 'b\nc');
});

test('the delivering skill and its pipeline guide stop older runs without asking, and say the unreachable once', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { PLUGIN } = await import('./helpers.mjs');
  const skill = fs.readFileSync(path.join(PLUGIN, 'skills/delivering/SKILL.md'), 'utf8');
  const guide = fs.readFileSync(path.join(PLUGIN, 'skills/delivering/references/watching-the-pipeline.md'), 'utf8');
  // Key terms, not sentences: the wording may change, the rules stay.
  assert.match(skill, /\bolder runs?\b/i);
  assert.match(skill, /\bnever ask\b|\bwithout asking\b/i);
  assert.match(guide, /\bwithout asking\b/i);
  assert.match(guide, /\bonce\b[^.\n]*\breport\b/i, 'the unreachable is said once, in the report');
});
