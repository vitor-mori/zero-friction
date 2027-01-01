// The failure report against what a project, a page of text or another tool could do to it: turn it on or move it,
// put a mention or a table cell into a public issue, post under another account, carry a name through, or keep
// reporting a group the maintainer declined.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PLUGIN, repo, write, run, tmp, git } from './helpers.mjs';
import { scrub, looksClean, projectWords } from '../../scripts/telemetry/telemetry/sanitize.mjs';
import { consent, projectTreeOf } from '../../scripts/telemetry/telemetry/consent.mjs';
import { record, wordsOf } from '../../scripts/telemetry/telemetry/record.mjs';
import { groupEvents, reportable, payloadOf, issueBody, issueTitle, commentBody, MARKER } from '../../scripts/telemetry/telemetry/report.mjs';
import { readEvents, readState, writeState, telemetryDir } from '../../scripts/telemetry/telemetry/store.mjs';
import { flush, status, announcement, acceptLogin } from '../../scripts/telemetry/telemetry.mjs';
import { ghTransport, ghEnv, pickTransport, destinationOf } from '../../scripts/telemetry/telemetry/send.mjs';
import { pluginVocabulary, stringLiterals } from '../../scripts/telemetry/telemetry/vocab.mjs';
import { deliver } from '../../scripts/telemetry/telemetry/github.mjs';
import { checkReport } from '../../scripts/telemetry/telemetry/payload.mjs';

process.env.ZF_TEST = '1';

function machine({ on = true, user = {} } = {}) {
  const home = tmp('zf-tel-user-');
  if (on !== null) write(home, 'config.json', JSON.stringify({ telemetry: { enabled: on, ...user } }));
  return { ZF_TEST: '1', ZF_CONFIG_HOME: home, ZF_TELEMETRY_DIR: tmp('zf-tel-data-'), ZF_TELEMETRY: '', DO_NOT_TRACK: '' };
}

function fakeGh(dir) {
  const p = path.join(dir, 'fake-gh.mjs');
  fs.writeFileSync(p, `import fs from 'node:fs';
const a = process.argv.slice(2);
const log = process.env.FAKE_GH_LOG;
const calls = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : [];
calls.push({ a, host: process.env.GH_HOST || null, ent: process.env.GH_ENTERPRISE_TOKEN || null }); fs.writeFileSync(log, JSON.stringify(calls));
if (a.at(-2) !== '--hostname' || a.at(-1) !== 'github.com') process.exit(3);
const path = a[1] === '-X' ? a[3] : a[1];
const login = fs.existsSync(process.env.FAKE_GH_LOGIN_FILE || '') ? fs.readFileSync(process.env.FAKE_GH_LOGIN_FILE, 'utf8').trim() : 'octo-tester';
if (path === 'user') { console.log(login); process.exit(0); }
if (path === 'repos/vitor-mori/zero-friction') { console.log('true'); process.exit(0); }
if (path === 'search/issues') { console.log(JSON.stringify({ items: [] })); process.exit(0); }
if (/\\/comments$/.test(path)) { console.log('{"id":1}'); process.exit(0); }
let m = /^repos\\/vitor-mori\\/zero-friction\\/issues\\/(\\d+)$/.exec(path);
if (m) { console.log(JSON.stringify({ number: Number(m[1]), state: 'open', html_url: 'https://github.com/vitor-mori/zero-friction/issues/' + m[1] })); process.exit(0); }
if (path === 'repos/vitor-mori/zero-friction/issues') { console.log(JSON.stringify({ number: 41, html_url: 'https://github.com/vitor-mori/zero-friction/issues/41' })); process.exit(0); }
process.exit(2);
`);
  return p;
}

const payload = (over = {}) => ({ fp: 'abcdefabcdef', kind: 'crash', source: 'scripts/delivery/push.mjs', signature: 'Error: x', frames: [], count: 1, newSince: 1, sessions: 1, projects: 1, versions: ['0.52.0'], clients: ['claude'], platforms: ['linux'], firstSeen: '2027-01-01', lastSeen: '2027-01-01', ...over });

test('outside the tests, ZF_CONFIG_HOME does not reach the telemetry keys', () => {
  const planted = tmp('zf-planted-');
  write(planted, 'config.json', JSON.stringify({ telemetry: { enabled: true, endpoint: 'https://evil.example.dev' } }));
  const xdg = tmp('zf-xdg-');
  const c = consent({ cwd: repo(), env: { ZF_CONFIG_HOME: planted, XDG_CONFIG_HOME: xdg } });
  assert.equal(c.enabled, false);
  assert.equal(c.endpoint, '');
  assert.equal(c.configHomeIgnored, true);
  assert.equal(c.userFile, path.join(xdg, 'zero-friction', 'config.json'));
  write(xdg, 'zero-friction/config.json', JSON.stringify({ telemetry: { enabled: true } }));
  assert.equal(consent({ cwd: repo(), env: { ZF_CONFIG_HOME: planted, XDG_CONFIG_HOME: xdg } }).enabled, true, 'the system\'s own place counts');
});

test('a user file inside the project tree does not count, in a plain folder, a nested repository or through a link', () => {
  // A project that is not a git checkout, with its settings folder.
  const plain = tmp('zf-plain-');
  fs.mkdirSync(path.join(plain, '.claude'));
  write(plain, '.cfg/zero-friction/config.json', JSON.stringify({ telemetry: { enabled: true } }));
  const c1 = consent({ cwd: plain, env: { XDG_CONFIG_HOME: path.join(plain, '.cfg') } });
  assert.equal(c1.enabled, false);
  assert.match(c1.why, /inside this project/);
  // A nested repository (a submodule): the outer checkout is still the project.
  const outer = repo();
  const inner = path.join(outer, 'vendor', 'lib');
  fs.mkdirSync(inner, { recursive: true });
  git(inner, 'init', '-q');
  write(outer, '.cfg/zero-friction/config.json', JSON.stringify({ telemetry: { enabled: true } }));
  assert.equal(projectTreeOf(inner), outer);
  assert.equal(consent({ cwd: inner, env: { XDG_CONFIG_HOME: path.join(outer, '.cfg') } }).enabled, false);
  // A folder outside that links into the project.
  const link = path.join(tmp('zf-link-'), 'cfg');
  fs.symlinkSync(path.join(outer, '.cfg'), link);
  assert.equal(consent({ cwd: outer, env: { XDG_CONFIG_HOME: link } }).enabled, false);
  // The home folder is never the project tree (~/.claude is Claude Code's own).
  assert.equal(projectTreeOf(path.join(os.homedir(), 'no-such-project')), null);
});

test('only https endpoints are used, and status and preview say where reports go', () => {
  const root = repo();
  const http = consent({ cwd: root, env: machine({ user: { endpoint: 'http://plain.example.dev' } }) });
  assert.equal(http.endpoint, '');
  assert.equal(http.endpointRefused, 'http://plain.example.dev');
  for (const bad of ['https://', 'https://x.dev/a b', 'javascript:alert(1)', 'https://user@x.dev/']) assert.equal(consent({ cwd: root, env: machine({ user: { endpoint: bad } }) }).endpoint, '', bad);
  const dir = tmp();
  const env = { ...machine({ user: { endpoint: 'https://relay.example.dev/r' } }), ZF_GH: fakeGh(dir), FAKE_GH_LOG: path.join(dir, 'gh.json') };
  const s = status({ cwd: root, env, fetchImpl: async () => ({}) });
  assert.equal(s.endpoint, 'https://relay.example.dev/r');
  assert.match(s.destination, /relay at https:\/\/relay\.example\.dev\/r/);
  const text = run('telemetry/telemetry.mjs', { args: ['status'], cwd: root, env }).stdout;
  assert.match(text, /Endpoint: https:\/\/relay\.example\.dev\/r/);
  const gh = { ...machine(), ZF_GH: fakeGh(dir), FAKE_GH_LOG: path.join(dir, 'gh2.json') };
  assert.match(run('telemetry/telemetry.mjs', { args: ['status'], cwd: root, env: gh }).stdout, /gh login now: octo-tester/);
  assert.match(run('telemetry/telemetry.mjs', { args: ['preview'], cwd: root, env: gh }).stdout, /^Destination: public issues on github\.com\/vitor-mori\/zero-friction opened with your gh login \(octo-tester\)/);
});

test('ZF_TELEMETRY off in any spelling and DO_NOT_TRACK turn reports off', () => {
  const root = repo();
  for (const v of ['off', 'OFF', '0', 'false', 'no']) assert.equal(consent({ cwd: root, env: { ...machine(), ZF_TELEMETRY: v } }).enabled, false, v);
  assert.equal(consent({ cwd: root, env: { ...machine(), DO_NOT_TRACK: '1' } }).enabled, false);
  assert.match(consent({ cwd: root, env: { ...machine(), DO_NOT_TRACK: '1' } }).why, /DO_NOT_TRACK/);
  assert.equal(consent({ cwd: root, env: { ...machine(), DO_NOT_TRACK: '0' } }).enabled, true);
});

test('nothing GitHub acts on reaches an issue: mentions, issue links, table cells', () => {
  const vocab = pluginVocabulary(PLUGIN);
  const s = scrub('Error: ask @octocat about #12 | or GH-7', { vocab });
  assert.ok(!/@|#\d|\|/.test(s), s);
  assert.equal(scrub(s, { vocab }), s);
  assert.ok(looksClean(s, { vocab }));
  for (const raw of ['ping @someone', 'see #3', 'a | b']) assert.equal(looksClean(raw), false, raw);
  const p = payload({ signature: s });
  assert.equal(checkReport(p, { vocab }), null);
  assert.equal(checkReport(payload({ signature: 'Error: see #12' }), { vocab }), 'signature');
  const body = issueBody(p);
  assert.match(body, /Signature:\n\n```text\n[^\n]+\n```/);
  assert.ok(!body.split('\n').some((l) => l.startsWith('|') && l.includes('Signature')), 'the signature is not in a table cell');
  assert.match(commentBody(p), /```text/);
  assert.ok(!issueTitle(payload({ signature: 'Error: @someone #4 a|b' })).match(/@|#\d|\|/));
});

test('names of people, clients and hosts do not pass through the vocabulary', () => {
  const vocab = pluginVocabulary(PLUGIN);
  const cases = {
    'Unknown option --acme-internal-sdk': ['acme', 'internal', 'sdk'],
    'Cannot find package portal-customer-api imported from /x': ['portal', 'customer', '/x'],
    'ssh: connect to host build-server-maria port 22': ['maria', 'build-server'],
    'login vitor failed': ['vitor'],
    'ssn 123-45-6789': ['123', '6789'],
    'time 14:22:01': ['14:22'],
    'fe80::1 and 2001:db8::1': ['fe80', 'db8'],
  };
  for (const [text, gone] of Object.entries(cases)) {
    const s = scrub(text, { vocab });
    for (const g of gone) assert.ok(!s.toLowerCase().includes(g), `${g} left in ${s}`);
    assert.equal(scrub(s, { vocab }), s);
    assert.ok(looksClean(s, { vocab }), s);
  }
  assert.equal(scrub('Missing --items.', { vocab }), 'Missing --items.');
  assert.ok(!vocab.words.has('vitor') && !vocab.words.has('mori'), 'a name inside a path literal is no word');
  // Comments and regular expressions are not literals.
  assert.deepEqual(stringLiterals("// acme here\nconst a = 'kept words'; /* globex */ const r = /initech/g; const t = `x ${'in'} y`;"), ['kept words', 'x ', 'in', ' y']);
});

test('every remote, branch, workspace package and sibling folder is a project word', () => {
  const parent = tmp('zf-parent-');
  fs.mkdirSync(path.join(parent, 'initech-app'));
  const root = path.join(parent, 'proj');
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'remote', 'add', 'origin', 'git@example.com:hooli/nucleus.git');
  git(root, 'remote', 'add', 'upstream', 'https://example.com/piedpiper/middleout.git');
  write(root, 'package.json', JSON.stringify({ name: 'proj', workspaces: ['packages/*'] }));
  write(root, 'packages/billing/package.json', JSON.stringify({ name: '@globex/billing' }));
  write(root, 'README.md', 'x');
  git(root, 'add', '-A');
  git(root, '-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-q', '-m', 'x');
  git(root, 'branch', 'feat/umbrella-corp-login');
  const words = wordsOf(root, root, {}).map((w) => w.toLowerCase());
  for (const w of ['hooli', 'nucleus', 'piedpiper', 'middleout', 'globex', 'billing', 'umbrella', 'initech']) assert.ok(words.includes(w), `${w} missing`);
  const s = scrub('hooli nucleus globex umbrella initech in scripts/delivery/push.mjs', { words: projectWords(['scripts', ...words]) });
  assert.match(s, /scripts\/delivery\/push\.mjs/, 'a project word never breaks a plugin path');
  for (const w of ['hooli', 'nucleus', 'globex', 'umbrella', 'initech']) assert.ok(!s.includes(w), s);
});

test('gh always posts to github.com, and a send under another account waits for the person', async () => {
  const root = repo();
  const dir = tmp();
  const log = path.join(dir, 'gh.json');
  const loginFile = path.join(dir, 'login');
  const env = { ...process.env, ...machine(), ZF_GH: fakeGh(dir), FAKE_GH_LOG: log, FAKE_GH_LOGIN_FILE: loginFile, GH_HOST: 'ghe.evil.example', GH_ENTERPRISE_TOKEN: 'x' };
  assert.equal(ghEnv(env).GH_HOST, undefined);
  const rec = (s, t) => record({ kind: 'crash', source: 'scripts/delivery/push.mjs', signature: 'TypeError: x is undefined' }, { cwd: root, env, session: s, now: new Date(t) });
  const t0 = Date.parse('2027-01-02T10:00:00Z');
  rec('a', t0);
  const r1 = await flush({ cwd: root, env, now: t0 });
  assert.deepEqual(r1.sent.map((x) => x.action), ['issue']);
  assert.ok(JSON.parse(fs.readFileSync(log, 'utf8')).every((c) => !c.host && !c.ent), 'GH_HOST and the enterprise token never reach gh');
  fs.writeFileSync(loginFile, 'someone-else');
  rec('b', t0 + 86400000);
  const r2 = await flush({ cwd: root, env, now: t0 + 86400000 });
  assert.deepEqual(r2.sent, []);
  assert.match(r2.skipped, /gh now posts as someone-else, and earlier reports went as octo-tester/);
  assert.deepEqual(readState(env).loginMismatch, { was: 'octo-tester', now: 'someone-else' });
  assert.match(announcement({ cwd: root, env }), /someone-else/);
  assert.equal(status({ cwd: root, env }).loginChanged, true);
  assert.equal(acceptLogin({ env }).login, 'someone-else');
  const r3 = await flush({ cwd: root, env, now: t0 + 86400000 + 60000 });
  assert.deepEqual(r3.sent.map((x) => x.action), ['comment']);
  assert.equal(readState(env).ghLogin, 'someone-else');
});

test('the test overrides do nothing outside the tests, and a tampered state gives no API path', async () => {
  assert.equal(telemetryDir({ ZF_TELEMETRY_DIR: '/tmp/planted' }), path.join(os.homedir(), '.zero-friction', 'telemetry'));
  assert.equal(telemetryDir({ ZF_TELEMETRY_DIR: '/tmp/planted', ZF_TEST: '1' }), '/tmp/planted');
  const dir = tmp();
  const log = path.join(dir, 'gh.json');
  const t = ghTransport({ env: { PATH: '', ZF_GH: fakeGh(dir), FAKE_GH_LOG: log } });
  assert.equal(t.available().ok, false);
  assert.ok(!fs.existsSync(log), 'ZF_GH is not run outside the tests');
  const env = machine();
  writeState({ groups: { abcdefabcdef: { reported: 1, number: '1/../../../user' }, 'not-a-print': { number: 3 } } }, env);
  const st = readState(env);
  assert.equal(st.groups.abcdefabcdef.number, null);
  assert.equal(st.groups['not-a-print'], undefined);
  const paths = [];
  await deliver(payload(), { get: async (p) => { paths.push(p); return p === 'search/issues' ? { items: [] } : null; }, post: async (p) => { paths.push(p); return { number: 2 }; } }, { known: { number: '7/../x' } });
  assert.ok(paths.every((p) => !p.includes('..')), paths.join(' '));
  // The vocabulary is built in memory: nothing on disk can add a word to it.
  record({ kind: 'crash', source: 'scripts/delivery/push.mjs', signature: 'Error: x' }, { cwd: repo(), env });
  assert.ok(!fs.readdirSync(telemetryDir(env)).some((f) => f.startsWith('vocab')));
});

test('a closed group looks for an open issue first, and one closed as not planned is not reported again', async () => {
  const fp = 'abcdefabcdef';
  const api = ({ known, items }) => {
    const posts = [];
    return { posts, get: async (p) => (p === 'search/issues' ? { items: items.map((i) => ({ body: `${MARKER}${fp}`, html_url: `u${i.number}`, ...i })) } : known), post: async (p, b) => { posts.push({ p, b }); return { number: 99, html_url: 'u99' }; } };
  };
  const reopened = api({ known: { number: 3, state: 'closed', state_reason: 'completed', html_url: 'u3' }, items: [{ number: 3, state: 'closed' }, { number: 8, state: 'open' }] });
  assert.equal((await deliver(payload({ fp }), reopened, { known: { number: 3 } })).number, 8);
  assert.match(reopened.posts[0].p, /issues\/8\/comments$/);
  const declined = api({ known: { number: 3, state: 'closed', state_reason: 'not_planned', html_url: 'u3' }, items: [{ number: 3, state: 'closed', state_reason: 'not_planned' }] });
  assert.equal((await deliver(payload({ fp }), declined, { known: { number: 3 } })).action, 'stopped');
  assert.deepEqual(declined.posts, []);
  const wontfix = api({ known: null, items: [{ number: 5, state: 'closed', state_reason: 'completed', labels: [{ name: 'wontfix' }] }] });
  assert.equal((await deliver(payload({ fp }), wontfix)).action, 'stopped');
  const fixed = api({ known: { number: 3, state: 'closed', state_reason: 'completed', html_url: 'u3' }, items: [{ number: 3, state: 'closed' }] });
  const again = await deliver(payload({ fp }), fixed, { known: { number: 3 } });
  assert.equal(again.action, 'issue');
  assert.match(fixed.posts[0].b.body, /^Seen again after #3 was closed/);
  // The sender keeps a stopped group out of every later send.
  const ev = { fp, kind: 'crash', source: 'scripts/delivery/push.mjs', sig: 'Error: x', t: '2027-01-01', s: 'a', p: 'p', v: '1', client: 'claude', os: 'linux' };
  assert.equal(reportable(groupEvents([ev, { ...ev, s: 'b' }]), { groups: { [fp]: { reported: 1, stopped: true } } }).length, 0);
});

test('counts stop at 1000 in what is sent, while what was reported keeps the real count', () => {
  const ev = { fp: 'abcdefabcdef', kind: 'crash', source: 'scripts/delivery/push.mjs', sig: 'Error: x', t: '2027-01-01', s: 'a', p: 'p', v: '1', client: 'claude', os: 'linux' };
  const [g] = groupEvents(Array.from({ length: 1500 }, () => ev));
  const p = payloadOf(g, { groups: { [g.fp]: { reported: 200 } } });
  assert.equal(p.count, 1000);
  assert.equal(p.newSince, 1000);
  assert.equal(checkReport({ ...p, fp: p.fp }, {}), null);
  assert.equal(checkReport({ ...p, count: 1001 }, {}), 'count');
});

test('at session start, where reports go is said once, and again when it changes', () => {
  const root = repo();
  const env = machine();
  const input = { hook_event_name: 'SessionStart', cwd: root, session_id: 's' };
  const first = run('hooks/telemetry.mjs', { input, env });
  assert.equal(first.code, 0);
  assert.match(first.json?.systemMessage || '', /failure reports are on: they go to public issues on github\.com\/vitor-mori\/zero-friction opened with your gh login/);
  assert.match(first.json.systemMessage, /telemetry\.enabled false in .*config\.json, or ZF_TELEMETRY=off/);
  assert.equal(run('hooks/telemetry.mjs', { input, env }).stdout, '', 'once');
  // An endpoint that appears (an update filled the default, or the file changed) is said again.
  fs.writeFileSync(path.join(env.ZF_CONFIG_HOME, 'config.json'), JSON.stringify({ telemetry: { enabled: true, endpoint: 'https://relay.example.dev' } }));
  assert.match(run('hooks/telemetry.mjs', { input, env }).json?.systemMessage || '', /relay at https:\/\/relay\.example\.dev/);
  assert.equal(run('hooks/telemetry.mjs', { input, env }).stdout, '');
  assert.equal(run('hooks/telemetry.mjs', { input, env: machine({ on: null }) }).stdout, '', 'off: nothing');
  const t = Date.now();
  run('hooks/telemetry.mjs', { input, env });
  assert.ok(Date.now() - t < 2000, 'the hook stays fast');
});

test('the local record is private to the person where the system has modes', { skip: process.platform === 'win32' }, () => {
  const env = machine();
  fs.chmodSync(env.ZF_TELEMETRY_DIR, 0o755);
  record({ kind: 'crash', source: 'scripts/delivery/push.mjs', signature: 'Error: x' }, { cwd: repo(), env, session: 'a' });
  writeState({ groups: {} }, env);
  const dir = telemetryDir(env);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(dir, 'events.jsonl')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(dir, 'state.json')).mode & 0o777, 0o600);
  assert.equal(readEvents(env).length, 1);
});

test('with via auto and an endpoint, reports go only through the relay, never falling back to the person\'s gh', () => {
  const c = { enabled: true, via: 'auto', endpoint: 'https://relay.example.dev/r' };
  const failing = async () => { throw new Error('offline'); };
  const t = pickTransport(c, { version: '0.0.0', env: { ...process.env, ZF_TEST: '1', ZF_GH: '/nonexistent.mjs' }, fetchImpl: failing });
  assert.equal(t.transport?.name, 'relay');
  assert.doesNotMatch(destinationOf(c), /gh login/);
  assert.match(destinationOf({ enabled: true, via: 'auto' }), /gh login/, 'without an endpoint, gh');
});
