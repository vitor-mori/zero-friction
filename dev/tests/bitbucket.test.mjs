import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRemote, client, SCOPES, STRATEGIES } from '../../scripts/delivery/bitbucket.mjs';

const fake = (answers) => {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
    const a = answers.shift() || { status: 200, body: {} };
    return { ok: a.status < 400, status: a.status, text: async () => (typeof a.body === 'string' ? a.body : JSON.stringify(a.body)) };
  };
  return { f, calls };
};
const env = { ZF_API_USER: 'u@x', ZF_GIT_HOST_TOKEN: 'tok' };
const where = { workspace: 'acme', repo: 'ui' };
const B = 'https://api.bitbucket.org/2.0/repositories/acme/ui';

test('bitbucket: remote parsing and credentials', () => {
  assert.deepEqual(parseRemote('git@bitbucket.org:acme/ui.git'), where);
  assert.deepEqual(parseRemote('https://vitor@bitbucket.org/acme/ui.git'), where);
  assert.deepEqual(parseRemote('https://bitbucket.org/acme/ui'), where);
  assert.equal(parseRemote('git@github.com:acme/ui.git'), null);
  assert.equal(client(where, {}), null, 'no token, no client');
  assert.ok(SCOPES.write.includes('write:pullrequest:bitbucket'));
  assert.ok(STRATEGIES.includes('squash'));
});

test('bitbucket: PR create, find, comments, pipelines, rerun and merge use the documented endpoints and bodies', async () => {
  const { f, calls } = fake([
    { status: 201, body: { id: 42, title: 'T', state: 'OPEN', links: { html: { href: 'https://bitbucket.org/acme/ui/pull-requests/42' } }, source: { branch: { name: 'delivery/DEV-1' } }, destination: { branch: { name: 'main' } } } },
    { status: 200, body: { values: [{ id: 42, state: 'OPEN', source: { branch: { name: 'delivery/DEV-1' } } }] } },
    { status: 200, body: { values: [{ id: 1, user: { display_name: 'Ana' }, content: { raw: 'fix this' }, inline: { path: 'a.ts', to: 3 } }, { id: 2, deleted: true }], next: `${B}/pullrequests/42/comments?page=2` } },
    { status: 200, body: { values: [{ id: 3, user: { display_name: 'Bo' }, content: { raw: 'ok' }, parent: { id: 1 } }] } },
    { status: 200, body: { values: [{ uuid: '{p1}', build_number: 7, state: { name: 'COMPLETED', result: { name: 'FAILED' } }, target: { commit: { hash: 'abcdef123' } } }] } },
    { status: 201, body: { uuid: '{p2}', build_number: 8 } },
    { status: 200, body: { id: 42, state: 'MERGED' } },
    { status: 409, body: { error: { message: 'You can\'t merge until you resolve all merge checks' } } },
  ]);
  const bb = client(where, env, f);
  const pr = await bb.createPr({ source: 'delivery/DEV-1', dest: 'main', title: 'T', description: 'D' });
  assert.equal(pr.id, 42); assert.equal(pr.url, 'https://bitbucket.org/acme/ui/pull-requests/42');
  assert.deepEqual(calls[0], { url: `${B}/pullrequests`, method: 'POST', body: { title: 'T', description: 'D', source: { branch: { name: 'delivery/DEV-1' } }, destination: { branch: { name: 'main' } }, close_source_branch: false } });
  assert.equal((await bb.findPr('delivery/DEV-1'))[0].id, 42);
  assert.match(decodeURIComponent(calls[1].url), /pullrequests\?q=source\.branch\.name="delivery\/DEV-1" AND state="OPEN"/);
  const cs = await bb.comments(42);
  assert.deepEqual(cs.map((c) => [c.id, c.file, c.line, c.parent]), [[1, 'a.ts', 3, null], [3, '', null, 1]], 'deleted skipped, pages followed');
  assert.equal(calls[3].url, `${B}/pullrequests/42/comments?page=2`);
  const ps = await bb.pipelines('delivery/DEV-1');
  assert.deepEqual([ps[0].number, ps[0].result], [7, 'FAILED']);
  assert.equal(calls[4].url, `${B}/pipelines?target.branch=delivery%2FDEV-1&sort=-created_on&pagelen=5`);
  assert.equal((await bb.rerun('delivery/DEV-1')).number, 8);
  assert.deepEqual(calls[5].body, { target: { type: 'pipeline_ref_target', ref_type: 'branch', ref_name: 'delivery/DEV-1' } });
  assert.equal((await bb.merge(42, { strategy: 'squash', closeSource: true })).state, 'MERGED');
  assert.deepEqual(calls[6].body, { type: 'pullrequest_merge_parameters', merge_strategy: 'squash', close_source_branch: true });
  await assert.rejects(bb.merge(42), /HTTP 409: You can't merge/);
});

test('bitbucket: steps carry their duration, and baseline gives median and p90 per step over finished runs', async () => {
  const step = (name, s) => ({ uuid: `{${name}}`, name, state: { name: 'COMPLETED', result: { name: 'SUCCESSFUL' } }, duration_in_seconds: s });
  const { f, calls } = fake([
    { status: 200, body: { values: [
      { uuid: '{a}', build_number: 3, state: { name: 'COMPLETED' }, target: { commit: { hash: 'a' } } },
      { uuid: '{b}', build_number: 2, state: { name: 'COMPLETED' }, target: { commit: { hash: 'b' } } },
      { uuid: '{c}', build_number: 1, state: { name: 'IN_PROGRESS' }, target: { commit: { hash: 'c' } } },
    ] } },
    { status: 200, body: { values: [step('lint', 60), step('test', 600)] } },
    { status: 200, body: { values: [step('lint', 80), step('test', 900)] } },
  ]);
  const bb = client(where, env, f);
  const r = await bb.baseline('master', 3);
  assert.deepEqual(r, [{ step: 'lint', runs: 2, median: 60, p90: 80 }, { step: 'test', runs: 2, median: 600, p90: 900 }]);
  assert.equal(calls.length, 3, 'the run still in progress is left out');
});
