import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../telemetry-relay/worker.mjs';
import { fingerprint } from '../../scripts/telemetry/telemetry/record.mjs';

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
  const res = await handle(post({ schema: 1, plugin: '0.52.0', reports: [report()] }), { GITHUB_TOKEN: 't0k' }, { fetchImpl: gh.fetchImpl });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.results[0].url, 'https://github.com/vitor-mori/zero-friction/issues/9');
  const create = gh.calls.find((c) => c.method === 'POST');
  assert.equal(create.auth, 'Bearer t0k');
  assert.match(create.body.title, /^\[telemetry\] crash in scripts\/delivery\/push\.mjs/);
});

test('the relay refuses anything outside the shape, and a fingerprint it did not compute', async () => {
  const env = { GITHUB_TOKEN: 't' };
  const bad = [
    report({ signature: 'Error: /home/maria/acme/app.ts' }),
    { ...report(), extra: 'x' },
    report({ source: '../../etc/passwd.mjs' }),
    report({ kind: 'exit' }),
    report({ fp: 'aaaaaaaaaaaa' }),
    report({ platforms: ['maria-laptop'] }),
  ];
  for (const r of bad) {
    const res = await handle(post({ schema: 1, reports: [r] }), env, { fetchImpl: async () => { throw new Error('GitHub must not be called'); } });
    assert.equal(res.status, 400, JSON.stringify(r));
  }
  assert.equal((await handle(new Request('https://x.dev/'), env)).status, 405);
  assert.equal((await handle(post('x'.repeat(40000)), env)).status, 413);
  assert.equal((await handle(post({ schema: 1, reports: [report()] }), {})).status, 503, 'no token: not configured');
  const limited = { GITHUB_TOKEN: 't', LIMITER: { limit: async () => ({ success: false }) } };
  assert.equal((await handle(post({ schema: 1, reports: [report()] }), limited)).status, 429);
});
