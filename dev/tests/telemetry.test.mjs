import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync, execFileSync } from 'node:child_process';
import { PLUGIN, repo, write, run, tmp } from './helpers.mjs';
import { scrub, projectWords, looksClean, crashSignature } from '../../scripts/telemetry/telemetry/sanitize.mjs';
import { consent } from '../../scripts/telemetry/telemetry/consent.mjs';
import { record, fingerprint } from '../../scripts/telemetry/telemetry/record.mjs';
import { pluginScriptOf, classifyFailure, ZF_ALIASES } from '../../scripts/telemetry/telemetry/classify.mjs';
import { groupEvents, reportable, payloadOf, issueBody, issueTitle, MARKER } from '../../scripts/telemetry/telemetry/report.mjs';
import { readEvents, readState } from '../../scripts/telemetry/telemetry/store.mjs';
import { flush, spawnIfDue } from '../../scripts/telemetry/telemetry.mjs';
import { relayTransport } from '../../scripts/telemetry/telemetry/send.mjs';
import { pluginVocabulary } from '../../scripts/telemetry/telemetry/vocab.mjs';
import { deliver } from '../../scripts/telemetry/telemetry/github.mjs';
import { compact } from '../../scripts/telemetry/telemetry/store.mjs';

// The test mode: only with it do ZF_CONFIG_HOME, ZF_TELEMETRY_DIR and ZF_GH move what the telemetry reads.
process.env.ZF_TEST = '1';

// A user file and a telemetry folder of the test's own, with reports on unless `on` is false.
function machine({ on = true, user = {} } = {}) {
  const home = tmp('zf-tel-user-');
  if (on !== null) write(home, 'config.json', JSON.stringify({ telemetry: { enabled: on, ...user } }));
  return { ZF_TEST: '1', ZF_CONFIG_HOME: home, ZF_TELEMETRY_DIR: tmp('zf-tel-data-'), ZF_TELEMETRY: '', DO_NOT_TRACK: '' };
}

// A fake gh: auth and repo reads succeed unless FAKE_GH_AUTH=fail; issues and comments are logged and numbered.
function fakeGh(dir) {
  const p = path.join(dir, 'fake-gh.mjs');
  fs.writeFileSync(p, `import fs from 'node:fs';
const a = process.argv.slice(2);
const log = process.env.FAKE_GH_LOG;
const calls = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : [];
calls.push(a); fs.writeFileSync(log, JSON.stringify(calls));
if (process.env.FAKE_GH_AUTH === 'fail') { console.error('gh: not logged in'); process.exit(1); }
const path = a[1] === '-X' ? a[3] : a[1];
if (a.at(-2) !== '--hostname' || a.at(-1) !== 'github.com') { console.error('no --hostname github.com'); process.exit(3); }
if (process.env.GH_HOST) { console.error('GH_HOST reached gh'); process.exit(4); }
if (path === 'user') { console.log(process.env.FAKE_GH_LOGIN || 'octo-tester'); process.exit(0); }
if (path === 'repos/vitor-mori/zero-friction') { console.log('true'); process.exit(0); }
if (path === 'search/issues') { console.log(process.env.FAKE_GH_SEARCH || JSON.stringify({ items: [] })); process.exit(0); }
let m = /^repos\\/vitor-mori\\/zero-friction\\/issues\\/(\\d+)$/.exec(path);
if (m) { console.log(JSON.stringify({ number: Number(m[1]), state: process.env.FAKE_GH_STATE || 'open', html_url: 'https://github.com/vitor-mori/zero-friction/issues/' + m[1] })); process.exit(0); }
if (/\\/comments$/.test(path)) { console.log('{"id":1}'); process.exit(0); }
if (path === 'repos/vitor-mori/zero-friction/issues') { console.log(JSON.stringify({ number: 41, html_url: 'https://github.com/vitor-mori/zero-friction/issues/41' })); process.exit(0); }
process.exit(2);
`);
  return p;
}

test('scrub leaves the plugin\'s wording and nothing of the project', () => {
  const words = projectWords(['acme/customer-portal', 'feat/DEV-42-login', 'maria', 'maria-laptop']);
  const s = scrub('Could not read C:\\Dev\\customer-portal\\src\\app.ts for maria@acme.com: token=ghp_abcdefghijklmnopqrstuv1234 at https://acme.atlassian.net/browse/DEV-42 "Acme Checkout" ação /home/maria/x.ts scripts/delivery/push.mjs commit 3f9a2b7c1d --items', { words });
  for (const bad of ['Dev', 'customer', 'portal', 'maria', 'acme', 'ghp_', 'atlassian', 'DEV-42', 'Checkout', 'ação', '3f9a2b7c1d', 'app.ts', 'x.ts']) assert.ok(!s.toLowerCase().includes(bad.toLowerCase()), `${bad} left in: ${s}`);
  assert.match(s, /scripts\/delivery\/push\.mjs/);
  assert.match(s, /--items/);
  assert.ok(looksClean(s), s);
  assert.equal(scrub('Missing --items.'), 'Missing --items.');
  assert.ok(!looksClean('path src/acme/app.ts'));
  assert.ok(scrub('x'.repeat(500)).length <= 240);
  assert.equal(scrub('DB_PASSWORD=hunter2 and secret_key: abc'), 'DB_PASSWORD=<secret> and secret_key=<secret>');
  assert.equal(scrub('token budget reached'), 'token budget reached', 'a key name without : or = is the plugin\'s own wording');
  for (const t of ['sk_live_51Habcdefghijklmn', 'Bearer eyJhbGciOiJIUzI1NiJ9', '-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----']) assert.match(scrub(t), /<secret>/, t);
});

test('with the plugin\'s vocabulary, only its own words and files are left', () => {
  const vocab = pluginVocabulary(PLUGIN);
  assert.equal(scrub('error: Environment variable PETROBRAS_DB_URL is required', { vocab }), 'error: Environment variable <w> is required');
  assert.equal(scrub('Cannot find module scripts/clients/petrobras/run.mjs', { vocab }), 'Cannot find module <path>');
  assert.equal(scrub('failed in scripts/delivery/push.mjs:12', { vocab }), 'failed in scripts/delivery/push.mjs:12');
  assert.equal(scrub('scripts/../../../etc/passwd', { vocab }), '<path>');
  let real;
  try { execSync('ACME_TOKEN=abc git push acme-client', { stdio: 'pipe', cwd: tmp() }); } catch (e) { real = e; }
  assert.match(crashSignature(real, PLUGIN, { vocab }).signature, /^Error: Command failed: git \(exit \d+\)$/, 'execSync errors have no cmd field');
  let missing;
  try { execFileSync('/no/such/tool', ['arg1']); } catch (e) { missing = e; }
  assert.equal(crashSignature(missing, PLUGIN, { vocab }).signature, 'Error: Command failed: tool (ENOENT)');
  // Cutting a long text leaves what cleaning again keeps as it is, so the relay's check passes.
  const long = 'the checks still failing after the last attempt and the report is missing sections '.repeat(5);
  for (let i = 0; i < 40; i++) { const a = scrub('x '.repeat(i) + long, { vocab }); assert.equal(scrub(a, { vocab }), a); }
  assert.equal(scrub('Unknown key: worktree.dir sessions: 3', { vocab }), 'Unknown key: <file> sessions: 3');
  assert.equal(scrub('session_id: 99 --token abc password hunter2x'), 'session_id=<secret> --token <secret> password=<secret>');
});

test('a crash keeps its class, a cleaned message and only the plugin\'s own frames', () => {
  const err = new TypeError("Cannot read properties of undefined (reading 'customerId')");
  err.stack = `${err.name}: ${err.message}\n    at parse (${PLUGIN}/scripts/delivery/push.mjs:12:5)\n    at /home/maria/app/node_modules/x/index.js:3:1`;
  const c = crashSignature(err, PLUGIN);
  assert.equal(c.signature, 'TypeError: Cannot read properties of undefined (reading <str>)');
  assert.deepEqual(c.frames, ['scripts/delivery/push.mjs:12']);
});

test('only the person\'s user file turns reports on; a project can only turn them off', () => {
  const off = repo();
  assert.equal(consent({ cwd: off, env: machine({ on: null }) }).enabled, false, 'off by default');
  assert.equal(consent({ cwd: off, env: machine() }).enabled, true);
  const team = repo({ telemetry: { enabled: true } });
  const c = consent({ cwd: team, env: machine({ on: null }) });
  assert.equal(c.enabled, false, 'a committed project file never turns it on');
  assert.equal(c.projectAsksOn, true);
  assert.equal(consent({ cwd: repo({ telemetry: { enabled: false } }), env: machine() }).enabled, false);
  assert.equal(consent({ cwd: off, env: { ...machine(), ZF_TELEMETRY: 'off' } }).enabled, false);
  const v = run('config/config.mjs', { args: ['validate', '--json'], cwd: team, env: { ZF_TEST: '1' } });
  assert.match(v.stdout, /telemetry\.enabled true in the project file is ignored/);
  assert.equal(run('config/config.mjs', { args: ['get', 'telemetry.enabled'], cwd: team, env: machine({ on: null }) }).stdout.trim(), 'false', 'the resolved config says what counts');
  // A "user file" a project could commit (ZF_CONFIG_HOME pointing inside a checkout) does not count.
  const inRepo = repo();
  write(inRepo, '.zf-user/config.json', JSON.stringify({ telemetry: { enabled: true } }));
  const c2 = consent({ cwd: inRepo, env: { ZF_TEST: '1', ZF_CONFIG_HOME: path.join(inRepo, '.zf-user') } });
  assert.equal(c2.enabled, false);
  assert.match(c2.why, /inside this project/);
  // A home folder kept in git (dotfiles) is another checkout: its user file still counts.
  const home = repo();
  write(home, 'cfg/config.json', JSON.stringify({ telemetry: { enabled: true } }));
  assert.equal(consent({ cwd: repo(), env: { ZF_TEST: '1', ZF_CONFIG_HOME: path.join(home, 'cfg') } }).enabled, true);
});

test('record writes nothing when off, and only cleaned events from plugin files when on', () => {
  const root = repo();
  const offEnv = machine({ on: null });
  assert.equal(record({ kind: 'usage', source: 'scripts/delivery/push.mjs', signature: 'Missing --branch.' }, { cwd: root, env: offEnv }), null);
  assert.deepEqual(readEvents(offEnv), []);
  const env = machine();
  const e = record({ kind: 'usage', source: 'scripts/delivery/push.mjs', signature: `Missing --branch in ${root}` }, { cwd: root, env, session: 's1' });
  assert.equal(e.sig, 'Missing --branch in <path>');
  assert.equal(e.fp, fingerprint({ kind: 'usage', source: 'scripts/delivery/push.mjs', signature: e.sig }));
  assert.notEqual(e.s, 's1', 'the session id is hashed');
  assert.equal(record({ kind: 'usage', source: '/etc/passwd', signature: 'x' }, { cwd: root, env }), null, 'sources outside the plugin are refused');
  assert.equal(record({ kind: 'nope', source: 'scripts/delivery/push.mjs', signature: 'x' }, { cwd: root, env }), null);
  assert.equal(readEvents(env).length, 1);
});

test('a script that throws records its crash and still fails as before', () => {
  const rel = 'scripts/telemetry/crash-fixture-test.mjs';
  const file = path.join(PLUGIN, rel);
  fs.writeFileSync(file, "import { isMain } from '../lib/args.mjs';\nif (isMain(import.meta.url)) throw new Error('no plan in ' + process.cwd());\n");
  try {
    const root = repo();
    const env = machine();
    const r = run(rel.replace(/^scripts\//, ''), { cwd: root, env });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /no plan in/);
    const [e] = readEvents(env);
    assert.equal(e.kind, 'crash');
    assert.equal(e.source, rel);
    assert.equal(e.sig, 'Error: no plan in <path>');
    assert.deepEqual(e.frames, [`${rel}:2`]);
    const quiet = machine({ on: null });
    assert.equal(run(rel.replace(/^scripts\//, ''), { cwd: root, env: quiet }).code, 1);
    assert.deepEqual(readEvents(quiet), []);
  } finally { fs.rmSync(file, { force: true }); }
});

test('a failed shell call is read for the plugin script it ran and how it failed', () => {
  assert.equal(pluginScriptOf('node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/push.mjs" --x'), 'scripts/delivery/push.mjs');
  assert.equal(pluginScriptOf(`cd /x && node ${PLUGIN}/scripts/config/config.mjs get paths`), 'scripts/config/config.mjs');
  assert.equal(pluginScriptOf('node .zero-friction/bin/zf.mjs wt create DEV-1'), `scripts/${ZF_ALIASES.wt}`);
  assert.equal(pluginScriptOf('node .zero-friction/bin/zf.mjs delivery/status.mjs'), 'scripts/delivery/status.mjs');
  assert.equal(pluginScriptOf('npm test'), null);
  assert.equal(pluginScriptOf('node "${CLAUDE_PLUGIN_ROOT}/scripts/nope/none.mjs"'), null);
  assert.deepEqual(classifyFailure('Exit code 1\nMissing --items.'), { kind: 'usage', signature: 'Missing --items.', code: '1' });
  assert.equal(classifyFailure('Exit code 1\nKey not found: paths.x').kind, 'exit');
  assert.equal(classifyFailure('Exit code 1\nError: x\n    at f (/p/scripts/a.mjs:1:2)'), null, 'crashes are the script\'s own to record');
  assert.equal(classifyFailure('Exit code 1\nRunning lint...\nerror: Environment variable X is required').kind, 'exit', 'only the first line counts');
  assert.equal(classifyFailure('Exit code 1\nMissing --items.', 'node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/full-check.mjs" && pnpm build').kind, 'exit', 'another program chained around it');
  assert.equal(classifyFailure('Exit code 1\nMissing --items.', 'cd /x && node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/send-feedback.mjs" send').kind, 'usage');
});

test('the hook records a refused plugin call in silence and ignores everything else', () => {
  const root = repo();
  const env = machine();
  const input = (command, error, extra = {}) => ({ hook_event_name: 'PostToolUseFailure', cwd: root, session_id: 'abc', tool_name: 'Bash', tool_input: { command }, error, ...extra });
  const r = run('hooks/telemetry.mjs', { input: input('node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/send-feedback.mjs" send', 'Exit code 1\nPass --items FF-1,FF-2.'), env });
  assert.equal(r.code, 0); assert.equal(r.stdout, ''); assert.equal(r.stderr, '');
  run('hooks/telemetry.mjs', { input: input('npm test', 'Exit code 1\nMissing --x'), env });
  run('hooks/telemetry.mjs', { input: input('node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/send-feedback.mjs"', 'Interrupted', { is_interrupt: true }), env });
  const events = readEvents(env);
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, 'usage');
  assert.equal(events[0].source, 'scripts/friction/send-feedback.mjs');
  const bad = run('hooks/telemetry.mjs', { input: 'not json', env });
  assert.equal(bad.code, 0); assert.equal(bad.stdout, '');
});

test('groups report once they meet their rule, and only what is new', () => {
  const ev = (kind, s, t = '2027-01-01', fp = kind) => ({ fp, kind, source: 'scripts/delivery/push.mjs', sig: 'Missing --branch.', t, s, p: 'p1', v: '0.52.0', client: 'claude', os: 'linux' });
  const groups = groupEvents([ev('usage', 'a'), ev('exit', 'a'), ev('exit', 'b'), ev('exit', 'c'), ev('crash', '')]);
  assert.deepEqual(reportable(groups).map((g) => g.kind).sort(), ['crash'], 'usage needs two sessions; exit never leaves');
  const two = groupEvents([ev('usage', 'a'), ev('usage', 'b', '2027-01-02')]);
  assert.equal(reportable(two).length, 1);
  assert.equal(reportable(two, { groups: { usage: { reported: 2 } } }).length, 0);
  const p = payloadOf(two[0], { groups: { usage: { reported: 1 } } });
  assert.equal(p.newSince, 1);
  assert.equal(p.sessions, 2);
  assert.equal(p.firstSeen, '2027-01-01'); assert.equal(p.lastSeen, '2027-01-02');
  assert.ok(!('s' in p) && !('p' in p));
  assert.match(issueBody(p), new RegExp(`${MARKER}usage`));
  assert.match(issueTitle(p), /^\[telemetry\] refused call in scripts\/delivery\/push\.mjs: Missing --branch\.$/);
});

test('flush opens an issue with gh, comments on it the next time, and waits a day between sends', async () => {
  const root = repo();
  const dir = tmp();
  const log = path.join(dir, 'gh.json');
  const env = { ...process.env, ...machine(), ZF_GH: fakeGh(dir), FAKE_GH_LOG: log };
  const rec = (s) => record({ kind: 'crash', source: 'scripts/delivery/push.mjs', signature: 'TypeError: x is undefined' }, { cwd: root, env, session: s });
  rec('a');
  const now = Date.parse('2027-01-02T10:00:00Z');
  const r1 = await flush({ cwd: root, env, now });
  assert.equal(r1.via, 'gh');
  assert.deepEqual(r1.sent.map((s) => s.action), ['issue']);
  const calls = JSON.parse(fs.readFileSync(log, 'utf8'));
  const create = calls.find((c) => c[1] === 'repos/vitor-mori/zero-friction/issues');
  assert.ok(create.find((a) => a.startsWith('title=[telemetry] crash in scripts/delivery/push.mjs')));
  assert.ok(!create.join(' ').includes(root), 'no local path in what is sent');
  assert.equal(readState(env).ghLogin, 'octo-tester', 'the account of the first send is kept');
  rec('b');
  assert.equal((await flush({ cwd: root, env, now: now + 3600000 })).skipped, 'sent less than a day ago');
  const r2 = await flush({ cwd: root, env, now: now + 86400000 });
  assert.deepEqual(r2.sent.map((s) => s.action), ['comment']);
  assert.equal(readState(env).groups[r2.sent[0].fp].reported, 2);
  assert.equal((await flush({ cwd: root, env, now: now + 3 * 86400000 })).skipped, 'nothing to report');
  assert.equal((await flush({ cwd: root, env, now: now + 3 * 86400000 + 3600000 })).skipped, 'tried less than a day ago', 'a try with nothing due also waits a day');
});

test('with no way to send, the reports wait on the machine and say why', async () => {
  const root = repo();
  const dir = tmp();
  const env = { ...process.env, ...machine(), ZF_GH: fakeGh(dir), FAKE_GH_LOG: path.join(dir, 'gh.json'), FAKE_GH_AUTH: 'fail' };
  record({ kind: 'crash', source: 'scripts/delivery/push.mjs', signature: 'Error: x' }, { cwd: root, env, session: 'a' });
  const r = await flush({ cwd: root, env });
  assert.deepEqual(r.sent, []);
  assert.match(r.skipped, /gh is missing, not signed in/);
  assert.equal(r.pending, 1);
  const s = run('telemetry/telemetry.mjs', { args: ['status', '--json'], cwd: root, env });
  assert.equal(s.json.enabled, true);
  assert.equal(s.json.pending, 1);
  assert.equal(s.json.transport, null);
  assert.equal(spawnIfDue({ cwd: root, env: { ...env, ZF_TELEMETRY: 'off' } }), false);
  assert.equal(spawnIfDue({ cwd: root, env }), false, 'a try that could not send waits a day too');
});

test('a failed issue search opens nothing, so the group\'s issue is never duplicated', async () => {
  const calls = [];
  const api = { get: async () => null, post: async (p) => { calls.push(p); return { number: 1 }; } };
  const r = await deliver({ fp: 'abc', kind: 'crash', source: 'scripts/delivery/push.mjs', signature: 'Error: x', frames: [], count: 1, newSince: 1, sessions: 1, projects: 1, versions: ['1'], clients: ['claude'], platforms: ['linux'], firstSeen: '2027-01-01', lastSeen: '2027-01-01' }, api);
  assert.equal(r.error, 'issue search failed');
  assert.deepEqual(calls, []);
});

test('a failure that comes back after its old events expired counts as new again', async () => {
  const root = repo();
  const dir = tmp();
  const env = { ...process.env, ...machine(), ZF_GH: fakeGh(dir), FAKE_GH_LOG: path.join(dir, 'gh.json') };
  const rec = (s, now) => record({ kind: 'crash', source: 'scripts/delivery/push.mjs', signature: 'Error: x' }, { cwd: root, env, session: s, now: new Date(now) });
  const day = 86400000; const t0 = Date.parse('2027-01-01T10:00:00Z');
  for (const s of ['a', 'b', 'c']) rec(s, t0);
  assert.equal((await flush({ cwd: root, env, now: t0 })).sent.length, 1);
  rec('d', t0 + 100 * day);
  const r = await flush({ cwd: root, env, now: t0 + 100 * day });
  assert.deepEqual(r.sent.map((x) => x.action), ['comment'], 'three old events dropped, one new one reported');
  assert.equal(readState(env).groups[r.sent[0].fp].reported, 1);
  assert.deepEqual(compact(env, t0 + 100 * day), {});
});

test('the plugin\'s default endpoint is used unless the person sets one', () => {
  const root = repo();
  assert.equal(consent({ cwd: root, env: machine() }).endpoint, '', 'no relay until one is deployed');
  assert.equal(consent({ cwd: root, env: machine({ user: { endpoint: 'https://mine.example.dev' } }) }).endpoint, 'https://mine.example.dev');
});

test('the relay gets the same payload as gh would and its links are kept', async () => {
  const root = repo();
  const env = { ...process.env, ...machine({ user: { endpoint: 'https://relay.example.dev/report' } }) };
  record({ kind: 'crash', source: 'scripts/delivery/push.mjs', signature: 'Error: x' }, { cwd: root, env, session: 'a' });
  let sent = null;
  const fetchImpl = async (url, init) => { sent = { url, body: JSON.parse(init.body) }; return { ok: true, status: 200, json: async () => ({ results: sent.body.reports.map((p) => ({ fp: p.fp, action: 'issue', number: 3, url: 'https://github.com/vitor-mori/zero-friction/issues/3' })) }) }; };
  const r = await flush({ cwd: root, env, fetchImpl });
  assert.equal(r.via, 'relay');
  assert.equal(sent.url, 'https://relay.example.dev/report');
  assert.equal(sent.body.schema, 1);
  assert.deepEqual(Object.keys(sent.body.reports[0]).sort(), ['clients', 'count', 'firstSeen', 'fp', 'frames', 'kind', 'lastSeen', 'newSince', 'platforms', 'projects', 'sessions', 'signature', 'source', 'versions']);
  assert.equal(r.sent[0].url, 'https://github.com/vitor-mori/zero-friction/issues/3');
  assert.equal(relayTransport({ endpoint: 'http://plain.example' }).available().ok, false, 'only https');
});
