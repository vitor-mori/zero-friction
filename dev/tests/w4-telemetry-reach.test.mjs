import test from 'node:test';
import assert from 'node:assert/strict';
import { repo, write, git, tmp } from './helpers.mjs';
import { buildHistoryVocabulary } from '../telemetry-relay/build.mjs';
import { handle } from '../telemetry-relay/worker.mjs';
import { toVocabulary, pluginVocabulary } from '../../scripts/telemetry/telemetry/vocab.mjs';
import { fingerprint, record } from '../../scripts/telemetry/telemetry/record.mjs';
import { relayTransport } from '../../scripts/telemetry/telemetry/send.mjs';
import { flush, status } from '../../scripts/telemetry/telemetry.mjs';
import { readState } from '../../scripts/telemetry/telemetry/store.mjs';
import { PLUGIN } from './helpers.mjs';

process.env.ZF_TEST = '1';

function machine(endpoint = 'https://relay.example.dev/r') {
  const home = tmp('zf-tel-user-');
  write(home, 'config.json', JSON.stringify({ telemetry: { enabled: true, endpoint } }));
  return { ...process.env, ZF_TEST: '1', ZF_CONFIG_HOME: home, ZF_TELEMETRY_DIR: tmp('zf-tel-data-'), ZF_TELEMETRY: '', DO_NOT_TRACK: '' };
}

test('the relay vocabulary is the union of the last releases, and records the version it was built from', () => {
  const root = repo();
  write(root, '.claude-plugin/plugin.json', JSON.stringify({ name: 'zero-friction', version: '0.1.0' }));
  write(root, 'scripts/old/gone.mjs', "throw new Error('frobnicated widget');\n");
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', '0.1.0: first');
  git(root, 'rm', '-q', 'scripts/old/gone.mjs');
  write(root, 'scripts/new/here.mjs', "console.log('brand new wording');\n");
  write(root, '.claude-plugin/plugin.json', JSON.stringify({ name: 'zero-friction', version: '0.2.0' }));
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', '0.2.0: second');
  write(root, 'scripts/wip/draft.mjs', "console.log('uncommitted phrase');\n");
  const v = buildHistoryVocabulary(root);
  assert.equal(v.version, '0.2.0');
  assert.deepEqual(v.releases, ['0.2.0', '0.1.0']);
  for (const f of ['scripts/old/gone.mjs', 'scripts/new/here.mjs', 'scripts/wip/draft.mjs']) assert.ok(v.files.includes(f), f);
  for (const w of ['frobnicated', 'widget', 'brand', 'uncommitted']) assert.ok(v.words.includes(w), w);
  const only = buildHistoryVocabulary(root, { releases: 0 });
  assert.ok(!only.files.includes('scripts/old/gone.mjs'), 'releases 0 reads this checkout only');
  assert.deepEqual(only.releases, []);
});

const report = (over = {}) => {
  const r = { kind: 'crash', source: 'scripts/delivery/push.mjs', signature: 'TypeError: x is undefined', frames: ['scripts/delivery/push.mjs:12'], count: 3, newSince: 3, sessions: 2, projects: 1, versions: ['0.52.0'], clients: ['claude'], platforms: ['linux'], firstSeen: '2027-01-01', lastSeen: '2027-01-02', ...over };
  return { fp: fingerprint(r), ...r };
};
const post = (body) => new Request('https://relay.example.dev/', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7' }, body: JSON.stringify(body) });
const kv = () => { const m = new Map(); return { get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); } }; };

test('a report a newer plugin sent with a file the relay does not know says the relay lags', async () => {
  const vocab = { ...pluginVocabulary(PLUGIN), version: '0.58.1' };
  const never = async () => { throw new Error('GitHub must not be called'); };
  const newer = await (await handle(post({ schema: 1, plugin: '0.60.0', reports: [report({ source: 'scripts/newer/script.mjs', frames: [], versions: ['0.60.0'] })] }), { GITHUB_TOKEN: 't', SEEN: kv() }, { vocab, fetchImpl: never })).json();
  assert.equal(newer.results[0].error, 'report refused: relay older than 0.60.0 (built from 0.58.1): source');
  const older = await (await handle(post({ schema: 1, plugin: '0.50.0', reports: [report({ source: 'scripts/made/up.mjs', frames: [] })] }), { GITHUB_TOKEN: 't', SEEN: kv() }, { vocab, fetchImpl: never })).json();
  assert.equal(older.results[0].error, 'report refused: source');
  const shape = await (await handle(post({ schema: 1, plugin: '0.60.0', reports: [report({ kind: 'exit' })] }), { GITHUB_TOKEN: 't', SEEN: kv() }, { vocab, fetchImpl: never })).json();
  assert.equal(shape.results[0].error, 'report refused: kind', 'a shape error is the sender\'s, whatever its version');
  assert.equal(toVocabulary({ files: ['a'] }).files.has('a'), true);
});

test('the sender tells a relay that was never reached from one that refused', async () => {
  const p = [{ fp: 'aaaaaaaaaaaa' }];
  const dns = relayTransport({ endpoint: 'https://r.example.dev', fetchImpl: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); } });
  assert.deepEqual(await dns.sendAll(p), [{ error: 'endpoint unreachable (network or proxy): ENOTFOUND', unreachable: true }]);
  const proxy = relayTransport({ endpoint: 'https://r.example.dev', fetchImpl: async () => ({ ok: false, status: 403, json: async () => { throw new Error('html'); } }) });
  assert.equal((await proxy.sendAll(p))[0].unreachable, true);
  const answer = (status, error) => relayTransport({ endpoint: 'https://r.example.dev', fetchImpl: async () => ({ ok: false, status, json: async () => ({ error }) }) });
  for (const code of [403, 407]) assert.equal((await answer(code, 'forbidden').sendAll(p))[0].unreachable, true, `a proxy's ${code} with JSON is not the relay`);
  for (const [code, error] of [[400, 'schema 1 with 1 to 5 reports'], [400, 'no client address'], [415, 'content-type must be application/json']]) {
    const r = (await answer(code, error).sendAll(p))[0];
    assert.equal(r.refused, undefined, `${code} ${error}: an answer to the whole post refuses no group`);
    assert.equal(r.error, error);
  }
  const big = (await answer(413, 'too large').sendAll(p))[0];
  assert.deepEqual([big.tooBig, big.refused], [true, undefined]);
  assert.match(big.error, /^batch too big \(HTTP 413/);
  const busy = relayTransport({ endpoint: 'https://r.example.dev', fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({ error: 'too many reports' }) }) });
  assert.equal((await busy.sendAll(p))[0].refused, undefined, 'too many is only for now');
});

test('a group the relay refused is skipped until the plugin version changes; an unreachable relay is named in status', async () => {
  const root = repo();
  const env = machine();
  record({ kind: 'crash', source: 'scripts/delivery/push.mjs', signature: 'TypeError: x is undefined' }, { cwd: root, env, session: 'a' });
  let calls = 0;
  const refuse = async (url, init) => { calls++; const { reports } = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ results: reports.map((r) => ({ fp: r.fp, error: 'report refused: source' })) }) }; };
  const day = 86400000; const t0 = Date.parse('2027-01-02T10:00:00Z');
  const r1 = await flush({ cwd: root, env, now: t0, fetchImpl: refuse, version: '0.58.1' });
  assert.equal(r1.errors[0].refused, true);
  const fp = r1.errors[0].fp;
  assert.equal(readState(env).groups[fp].refused.version, '0.58.1');
  assert.equal(status({ cwd: root, env }).lastTryReach, 'refused');
  const r2 = await flush({ cwd: root, env, now: t0 + day, fetchImpl: refuse, version: '0.58.1' });
  assert.equal(r2.skipped, 'nothing to report');
  assert.equal(calls, 1, 'the refused group takes no place the next day');
  const unreachable = async () => { calls++; throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
  const r3 = await flush({ cwd: root, env, now: t0 + 2 * day, fetchImpl: unreachable, version: '0.59.0' });
  assert.equal(calls, 2, 'a new plugin version tries the group again');
  assert.equal(r3.unreachable, true);
  const s = status({ cwd: root, env });
  assert.equal(s.lastTryReach, 'unreachable');
  assert.match(s.lastTryWhy, /endpoint unreachable \(network or proxy\): ENOTFOUND/);
});

test('a refusal because the relay lags is tried again after two days, not only at the next version', async () => {
  const root = repo();
  const env = machine();
  record({ kind: 'crash', source: 'scripts/delivery/push.mjs', signature: 'TypeError: x is undefined' }, { cwd: root, env, session: 'a' });
  let calls = 0;
  const lag = async (url, init) => { calls++; const { reports } = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ results: reports.map((r) => ({ fp: r.fp, error: 'report refused: relay older than 0.59.0 (built from 0.58.1): source' })) }) }; };
  const day = 86400000; const t0 = Date.parse('2027-01-02T10:00:00Z');
  await flush({ cwd: root, env, now: t0, fetchImpl: lag, version: '0.59.0' });
  assert.equal((await flush({ cwd: root, env, now: t0 + day, fetchImpl: lag, version: '0.59.0' })).skipped, 'nothing to report');
  await flush({ cwd: root, env, now: t0 + 3 * day, fetchImpl: lag, version: '0.59.0' });
  assert.equal(calls, 2);
});

test('a batch too big (413) makes the next send take half as many; a single report too big is refused', async () => {
  const root = repo();
  const env = machine();
  for (const n of [1, 2, 3, 4]) record({ kind: 'crash', source: 'scripts/delivery/push.mjs', signature: `TypeError: x${n} is undefined` }, { cwd: root, env, session: 'a' });
  const sizes = [];
  const tooBig = async (url, init) => { sizes.push(JSON.parse(init.body).reports.length); return { ok: false, status: 413, json: async () => ({ error: 'too large' }) }; };
  const day = 86400000; const t0 = Date.parse('2027-01-02T10:00:00Z');
  const r1 = await flush({ cwd: root, env, now: t0, fetchImpl: tooBig, version: '0.59.0' });
  assert.ok(r1.errors.every((e) => !e.refused), 'no group refused for a batch too big');
  const first = sizes[0];
  assert.ok(first > 1);
  assert.equal(readState(env).batch.max, Math.floor(first / 2));
  await flush({ cwd: root, env, now: t0 + day, fetchImpl: tooBig, version: '0.59.0' });
  assert.equal(sizes[1], Math.floor(first / 2), 'fewer the next day');
  while (sizes.at(-1) > 1) await flush({ cwd: root, env, now: t0 + sizes.length * day + day, fetchImpl: tooBig, version: '0.59.0' });
  await flush({ cwd: root, env, now: t0 + 20 * day, fetchImpl: tooBig, version: '0.59.0' });
  const st = readState(env);
  assert.equal(Object.values(st.groups).filter((g) => g.refused).length >= 1, true, 'one report alone too big is refused');
  assert.match(Object.values(st.groups).find((g) => g.refused).refused.why, /batch too big/);
});
