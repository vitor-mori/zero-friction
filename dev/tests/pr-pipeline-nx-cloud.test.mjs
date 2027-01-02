import test from 'node:test';
import assert from 'node:assert/strict';
import { write, repo } from './helpers.mjs';
import { client } from '../../scripts/delivery/bitbucket.mjs';
import { prPipeline, describe } from '../../scripts/delivery/pr-pipeline.mjs';
import { nxCloudRefusals, scanLogs } from '../../scripts/delivery/pr-pipeline/nx-cloud-logs.mjs';

const REFUSED = [
  'build\tRun pnpm nx affected -t build\t2027-01-02T10:00:00.0000000Z > nx run design:build',
  '2027-01-02T10:00:01.0000000Z  NX   Nx Cloud: Unable to write to the remote cache',
  '2027-01-02T10:00:01.0000000Z Response status: 401 Unauthorized. This organization exceeded the free plan limits.',
].join('\n');

test('nxCloudRefusals finds a refusal near a mention of Nx Cloud, and nothing in an ordinary log', () => {
  const lines = nxCloudRefusals(REFUSED);
  assert.ok(lines.length >= 1);
  assert.ok(lines.some((l) => /401 Unauthorized/.test(l) && !/^2027/.test(l)), lines.join('\n'));
  assert.deepEqual(nxCloudRefusals('GET /api 401 from the mock server\nall tests passed\n'), [], 'a 401 with no Nx Cloud near it');
  assert.deepEqual(nxCloudRefusals('NX   Successfully ran target build\nNx Cloud: remote cache hit\n'), []);
});

test('scanLogs stays within its time and log count, and a log that fails to read is left out', async () => {
  let t = 0;
  const now = () => t;
  const sources = [
    { name: 'a', read: async () => { t += 1000; return REFUSED; } },
    { name: 'b', read: async () => { throw new Error('no'); } },
    { name: 'c', read: async () => { t += 60000; return ''; } },
    { name: 'd', read: async () => REFUSED },
  ];
  const r = await scanLogs(sources, { budgetMs: 30000, maxLogs: 4, now });
  assert.deepEqual(r.found.map((f) => f.name), ['a']);
  assert.equal(r.unread, 2, 'b failed, d had no time left');
});

test('prPipeline warns when a job that passed shows Nx Cloud refusing the cache write', async () => {
  const root = repo();
  const answers = {
    'repos/o/r/commits/abc/check-runs?per_page=100': { check_runs: [{ name: 'build', status: 'completed', conclusion: 'success', details_url: 'https://github.com/o/r/actions/runs/1/job/2' }] },
    'repos/o/r/commits/abc/status': { statuses: [] },
    'repos/o/r/commits/abc/pulls': [],
  };
  const gh = async (args) => answers[args[1]];
  const { execFileSync } = await import('node:child_process');
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:o/r.git'], { cwd: root });
  const r = await prPipeline(root, { gitHost: { kind: 'github' } }, { branch: 'feat', commit: 'abc', gh, keepOlder: true, readLog: async (i) => (i.name === 'build' ? REFUSED : '') });
  assert.equal(r.state, 'passed');
  assert.match(r.nxCloudWrite.warning, /Nx Cloud refused to write the remote cache in build/);
  assert.match(describe(r), /^- warning: Nx Cloud refused/m);
  const quiet = await prPipeline(root, { gitHost: { kind: 'github' } }, { branch: 'feat', commit: 'abc', gh, keepOlder: true });
  assert.equal(quiet.nxCloudWrite, undefined, 'an injected gh reads no real logs');
});

test('prPipeline reads the logs of Bitbucket steps that passed, in an Nx workspace only', async () => {
  const root = repo();
  write(root, 'nx.json', '{}');
  const routes = {
    '/pipelines?': { values: [{ uuid: '{p1}', build_number: 5, state: { name: 'COMPLETED', result: { name: 'SUCCESSFUL' } }, target: { commit: { hash: 'abc' }, ref_name: 'feat' }, created_on: '2027-01-02T10:00:00Z' }] },
    '/pipelines/%7Bp1%7D/steps/%7Bs1%7D/log': REFUSED,
    '/pipelines/%7Bp1%7D/steps': { values: [{ uuid: '{s1}', name: 'test', state: { name: 'COMPLETED', result: { name: 'SUCCESSFUL' } } }] },
    '/commit/abc/statuses': { values: [] },
    '/pullrequests': { values: [] },
  };
  const f = async (url) => {
    const p = url.replace('https://api.bitbucket.org/2.0/repositories/acme/ui', '');
    const hit = Object.entries(routes).find(([k]) => p.startsWith(k));
    const body = hit ? hit[1] : {};
    return { ok: true, status: 200, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
  };
  const bb = client({ workspace: 'acme', repo: 'ui' }, { ZF_API_USER: 'u@x', ZF_GIT_HOST_TOKEN: 't' }, f);
  const r = await prPipeline(root, {}, { host: 'bitbucket', branch: 'feat', commit: 'abc', bb, keepOlder: true });
  assert.equal(r.state, 'passed', JSON.stringify(r));
  assert.match(r.nxCloudWrite?.warning || '', /in test, which passed/);
});
