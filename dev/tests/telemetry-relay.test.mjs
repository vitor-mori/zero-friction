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
const post = (body) => new Request('https://relay.example.dev/', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });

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
    const res = await handle(post({ schema: 1, reports: [report({ signature: `TypeError: x is undefined at step ${i}` })] }), env, { fetchImpl: gh.fetchImpl, vocab, today: '2027-01-02' });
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
