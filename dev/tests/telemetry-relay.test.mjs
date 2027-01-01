import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../telemetry-relay/worker.mjs';
import { fingerprint } from '../../scripts/telemetry/telemetry/record.mjs';
import { pluginVocabulary } from '../../scripts/telemetry/telemetry/vocab.mjs';
import { PLUGIN } from './helpers.mjs';

const vocab = pluginVocabulary(PLUGIN);
const kv = () => { const m = new Map(); return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); } }; };

const report = (over = {}) => {
  const r = { kind: 'crash', source: 'scripts/delivery/push.mjs', signature: 'TypeError: x is undefined', frames: ['scripts/delivery/push.mjs:12'], count: 3, newSince: 3, sessions: 2, projects: 1, versions: ['0.52.0'], clients: ['claude'], platforms: ['linux'], firstSeen: '2027-01-01', lastSeen: '2027-01-02', ...over };
  return { fp: fingerprint(r), ...r, ...(over.fp ? { fp: over.fp } : {}) };
};
const post = (body, { ip = '203.0.113.7', type = 'application/json' } = {}) => new Request('https://relay.example.dev/', { method: 'POST', headers: { ...(type ? { 'content-type': type } : {}), ...(ip ? { 'cf-connecting-ip': ip } : {}) }, body: typeof body === 'string' ? body : JSON.stringify(body) });

function fakeGithub() {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    calls.push({ method: init.method, path: u.pathname, auth: init.headers.authorization, body: init.body ? JSON.parse(init.body) : null });
    const ok = (b) => new Response(JSON.stringify(b), { status: 200 });
    if (u.pathname === '/search/issues') return ok({ items: [] });
    if (u.pathname.endsWith('/issues') && init.method === 'POST') return ok({ number: 9, html_url: 'https://github.com/vitor-mori/zero-friction/issues/9' });
    return new Response('{}', { status: 404 });
  };
  return { calls, fetchImpl };
}

test('the relay opens the issue with its own token for a clean report', async () => {
  const gh = fakeGithub();
  const env = { GITHUB_TOKEN: 't0k', SEEN: kv() };
  const res = await handle(post({ schema: 1, plugin: '0.52.0', reports: [report()] }), env, { fetchImpl: gh.fetchImpl, vocab, today: '2027-01-02' });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.results[0].url, 'https://github.com/vitor-mori/zero-friction/issues/9');
  const create = gh.calls.find((c) => c.method === 'POST');
  assert.equal(create.auth, 'Bearer t0k');
  assert.match(create.body.title, /^\[telemetry\] crash in scripts\/delivery\/push\.mjs/);
  assert.deepEqual(create.body.labels, ['telemetry']);
  // The same group again that day: its issue comes back as a success, GitHub is not called.
  const again = await handle(post({ schema: 1, reports: [report()] }), env, { fetchImpl: async () => { throw new Error('no call'); }, vocab, today: '2027-01-02' });
  assert.equal((await again.json()).results[0].url, 'https://github.com/vitor-mori/zero-friction/issues/9');
});

test('the relay opens at most ten new issues a day however many groups arrive', async () => {
  const gh = fakeGithub();
  const env = { GITHUB_TOKEN: 't', SEEN: kv() };
  const made = [];
  for (let i = 0; i < 12; i++) {
    const res = await handle(post({ schema: 1, reports: [report({ signature: `TypeError: x is undefined at step ${i}` })] }, { ip: `203.0.113.${i}` }), env, { fetchImpl: gh.fetchImpl, vocab, today: '2027-01-02' });
    made.push((await res.json()).results[0]);
  }
  assert.equal(made.filter((r) => r.url).length, 10);
  assert.equal(made.at(-1).error, 'daily cap reached');
});

test('one refused report does not hold back the others in the same post', async () => {
  const gh = fakeGithub();
  const res = await handle(post({ schema: 1, reports: [report({ source: 'scripts/newer/script.mjs' }), report()] }), { GITHUB_TOKEN: 't', SEEN: kv() }, { fetchImpl: gh.fetchImpl, vocab, today: '2027-01-02' });
  const { results } = await res.json();
  assert.match(results[0].error, /source/);
  assert.ok(results[1].url);
});

test('the relay refuses anything outside the shape, and a fingerprint it did not compute', async () => {
  const env = { GITHUB_TOKEN: 't', SEEN: kv() };
  const bad = [
    report({ signature: 'error: Environment variable PETROBRAS is required' }),
    report({ source: 'scripts/clients/acme/run.mjs' }),
    report({ signature: 'Error: /home/maria/acme/app.ts' }),
    { ...report(), extra: 'x' },
    report({ source: '../../etc/passwd.mjs' }),
    report({ kind: 'exit' }),
    report({ fp: 'aaaaaaaaaaaa' }),
    report({ platforms: ['maria-laptop'] }),
  ];
  for (const r of bad) {
    const res = await handle(post({ schema: 1, reports: [r] }), env, { vocab, fetchImpl: async () => { throw new Error('GitHub must not be called'); } });
    assert.match((await res.json()).results[0].error, /^report refused/, JSON.stringify(r));
  }
  assert.equal((await handle(new Request('https://x.dev/'), env, { vocab })).status, 405);
  assert.equal((await handle(post('x'.repeat(40000)), env, { vocab })).status, 413);
  assert.equal((await handle(post({ schema: 1, reports: [report()] }), { GITHUB_TOKEN: 't' }, { vocab })).status, 503, 'no KV: not configured');
  const limited = { GITHUB_TOKEN: 't', SEEN: kv(), LIMITER: { limit: async () => ({ success: false }) } };
  assert.equal((await handle(post({ schema: 1, reports: [report()] }), limited, { vocab })).status, 429);
});

test('the relay takes only JSON from a known address, and at most 20 posts a day from one', async () => {
  const gh = fakeGithub();
  const env = { GITHUB_TOKEN: 't', SEEN: kv() };
  const opts = { fetchImpl: gh.fetchImpl, vocab, today: '2027-01-02' };
  assert.equal((await handle(post({ schema: 1, reports: [report()] }, { type: 'text/plain' }), env, opts)).status, 415);
  assert.equal((await handle(post({ schema: 1, reports: [report()] }, { type: '' }), env, opts)).status, 415);
  assert.equal((await handle(post({ schema: 1, reports: [report()] }, { ip: '' }), env, opts)).status, 400);
  const statuses = [];
  for (let i = 0; i < 22; i++) statuses.push((await handle(post({ schema: 1, reports: [report()] }, { ip: '198.51.100.9' }), env, opts)).status);
  assert.deepEqual(statuses.slice(0, 20), Array(20).fill(200));
  assert.deepEqual(statuses.slice(20), [429, 429]);
  assert.ok(![...env.SEEN.m.keys()].some((k) => k.includes('198.51.100.9')), 'the address itself is not stored');
  assert.equal((await handle(post({ schema: 1, reports: [report()] }, { ip: '198.51.100.10' }), env, opts)).status, 200, 'another address is counted apart');
  assert.equal((await handle(post({ schema: 1, reports: [report()] }, { type: 'application/json; charset=utf-8' }), env, opts)).status, 200);
});

test('the relay refuses counts past 1000 and signatures GitHub would act on', async () => {
  const env = { GITHUB_TOKEN: 't', SEEN: kv() };
  const never = async () => { throw new Error('GitHub must not be called'); };
  for (const r of [report({ count: 5000, newSince: 5000 }), report({ sessions: 1001 }), report({ signature: 'Error: ping @octocat' }), report({ signature: 'Error: see #12' }), report({ signature: 'Error: a | b' })]) {
    const res = await handle(post({ schema: 1, reports: [r] }), env, { vocab, fetchImpl: never });
    assert.match((await res.json()).results[0].error, /^report refused/, JSON.stringify(r));
  }
});

test('a group closed as not planned is stopped, and the relay does not call GitHub for it again', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    calls.push(u.pathname);
    if (u.pathname === '/search/issues') return new Response(JSON.stringify({ items: [{ number: 4, state: 'closed', state_reason: 'not_planned', html_url: 'https://github.com/vitor-mori/zero-friction/issues/4', body: `zf-telemetry-${report().fp}` }] }), { status: 200 });
    if (init.method === 'POST') throw new Error('nothing is posted for a stopped group');
    return new Response('{}', { status: 404 });
  };
  const env = { GITHUB_TOKEN: 't', SEEN: kv() };
  const first = (await (await handle(post({ schema: 1, reports: [report()] }), env, { fetchImpl, vocab, today: '2027-01-02' })).json()).results[0];
  assert.equal(first.action, 'stopped');
  const n = calls.length;
  const again = (await (await handle(post({ schema: 1, reports: [report()] }), env, { fetchImpl, vocab, today: '2027-01-05' })).json()).results[0];
  assert.equal(again.action, 'stopped');
  assert.equal(calls.length, n);
});
