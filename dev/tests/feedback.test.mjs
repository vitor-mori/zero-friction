import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp } from './helpers.mjs';
import { parseFeedback, issueLink } from '../../scripts/friction/send-feedback.mjs';

const FILE = '.zero-friction/friction-feedback.md';

function record(root, a) {
  return run('friction/send-feedback.mjs', { args: ['record', '--pattern', a.pattern, '--piece', a.piece, '--where', a.where, '--scope', a.scope, '--json'], cwd: root });
}

// A fake gh: `auth status` succeeds unless FAKE_GH_AUTH=fail; `issue create` records its args and prints a URL.
function fakeGh(dir) {
  const p = path.join(dir, 'fake-gh.mjs');
  fs.writeFileSync(p, `import fs from 'node:fs';
const a = process.argv.slice(2);
if (a[0] === 'auth') process.exit(process.env.FAKE_GH_AUTH === 'fail' ? 1 : 0);
if (a[0] === 'issue' && a[1] === 'create') { fs.writeFileSync(process.env.FAKE_GH_LOG, JSON.stringify(a)); console.log('https://github.com/vitor-mori/zero-friction/issues/7'); process.exit(0); }
process.exit(2);
`);
  return p;
}

test('record appends numbered items and creates the file with a header', () => {
  const root = repo();
  const r1 = record(root, { pattern: 'Same storybook command typed 9 times', piece: 'ui.playgrounds start command', where: '.zero-friction/config.json', scope: 'local' });
  assert.equal(r1.code, 0, r1.stderr);
  assert.equal(r1.json.id, 'FF-1');
  const r2 = record(root, { pattern: 'Plan asked the same question in 3 deliveries', piece: 'rule in planning skill', where: 'skills/planning-deliveries', scope: 'generalizable' });
  assert.equal(r2.json.id, 'FF-2');
  const text = fs.readFileSync(path.join(root, FILE), 'utf8');
  assert.match(text, /^# Friction feedback/);
  assert.match(text, /## FF-2: Plan asked the same question in 3 deliveries\n- Pattern: Plan asked the same question in 3 deliveries\n- Piece: rule in planning skill\n- Where: skills\/planning-deliveries\n- Scope: generalizable\n- Sent: no/);
  assert.equal(record(root, { pattern: 'x', piece: 'y', where: 'z', scope: 'maybe' }).code, 1);
});

test('pending lists only generalizable items not sent yet', () => {
  const root = repo();
  record(root, { pattern: 'a', piece: 'p', where: 'w', scope: 'local' });
  record(root, { pattern: 'b', piece: 'p', where: 'w', scope: 'generalizable' });
  const r = run('friction/send-feedback.mjs', { args: ['pending', '--json'], cwd: root });
  assert.deepEqual(r.json.map((i) => i.id), ['FF-2']);
});

test('send uses gh when it is signed in, then marks the items with the issue link', () => {
  const root = repo(); const dir = tmp();
  record(root, { pattern: 'b', piece: 'p', where: 'w', scope: 'generalizable' });
  write(root, 'body.md', 'Agnostic text approved by the person.');
  const log = path.join(dir, 'gh.json');
  const r = run('friction/send-feedback.mjs', { args: ['send', '--items', 'FF-1', '--title', 'Friction: repeated question', '--body-file', 'body.md', '--json'], cwd: root, env: { ZF_TEST: '1', ZF_GH: fakeGh(dir), FAKE_GH_LOG: log } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.via, 'gh');
  assert.equal(r.json.url, 'https://github.com/vitor-mori/zero-friction/issues/7');
  const args = JSON.parse(fs.readFileSync(log, 'utf8'));
  assert.deepEqual(args.slice(0, 4), ['issue', 'create', '--repo', 'vitor-mori/zero-friction']);
  assert.ok(args.includes('--body-file'));
  assert.match(fs.readFileSync(path.join(root, FILE), 'utf8'), /- Sent: \d{4}-\d\d-\d\d https:\/\/github.com\/vitor-mori\/zero-friction\/issues\/7/);
  const again = run('friction/send-feedback.mjs', { args: ['pending', '--json'], cwd: root });
  assert.deepEqual(again.json, []);
});

test('send without gh returns what the GitHub MCP needs and a prefilled link, and marks nothing', () => {
  const root = repo(); const dir = tmp();
  record(root, { pattern: 'b', piece: 'p', where: 'w', scope: 'generalizable' });
  write(root, 'body.md', 'Agnostic text.');
  const r = run('friction/send-feedback.mjs', { args: ['send', '--items', 'FF-1', '--title', 'T', '--body-file', 'body.md', '--json'], cwd: root, env: { ZF_TEST: '1', ZF_GH: fakeGh(dir), FAKE_GH_AUTH: 'fail' } });
  assert.equal(r.code, 3);
  assert.equal(r.json.via, 'mcp-or-link');
  assert.deepEqual(r.json.mcp, { owner: 'vitor-mori', repo: 'zero-friction', title: 'T', body: 'Agnostic text.' });
  assert.match(r.json.link, /^https:\/\/github.com\/vitor-mori\/zero-friction\/issues\/new\?title=T&body=Agnostic%20text\./);
  assert.match(fs.readFileSync(path.join(root, FILE), 'utf8'), /- Sent: no/);
});

test('ZF_GH picks the gh program only in the plugin\'s tests (ZF_TEST=1)', () => {
  const root = repo(); const dir = tmp();
  record(root, { pattern: 'b', piece: 'p', where: 'w', scope: 'generalizable' });
  write(root, 'body.md', 'Agnostic text.');
  const log = path.join(dir, 'gh.json');
  const r = run('friction/send-feedback.mjs', { args: ['send', '--items', 'FF-1', '--title', 'T', '--body-file', 'body.md', '--json'], cwd: root, env: { ZF_TEST: '', ZF_GH: fakeGh(dir), FAKE_GH_LOG: log, PATH: path.dirname(process.execPath) } });
  assert.equal(fs.existsSync(log), false, 'the stand-in never ran');
  assert.equal(r.json?.via, 'mcp-or-link');
});

test('mark records an issue opened through the MCP, or a link handed to the person', () => {
  const root = repo();
  record(root, { pattern: 'b', piece: 'p', where: 'w', scope: 'generalizable' });
  record(root, { pattern: 'c', piece: 'p', where: 'w', scope: 'generalizable' });
  assert.equal(run('friction/send-feedback.mjs', { args: ['mark', '--items', 'FF-1', '--url', 'https://github.com/vitor-mori/zero-friction/issues/9'], cwd: root }).code, 0);
  assert.equal(run('friction/send-feedback.mjs', { args: ['mark', '--items', 'FF-2', '--link', 'https://github.com/vitor-mori/zero-friction/issues/new?title=T'], cwd: root }).code, 0);
  const items = parseFeedback(fs.readFileSync(path.join(root, FILE), 'utf8'));
  assert.match(items[0].sent, /issues\/9$/);
  assert.match(items[1].sent, /^link given \d{4}-\d\d-\d\d https:\/\/github.com\/vitor-mori\/zero-friction\/issues\/new/);
  assert.equal(run('friction/send-feedback.mjs', { args: ['mark', '--items', 'FF-9', '--url', 'x'], cwd: root }).code, 1);
});

test('send refuses local items and items already sent', () => {
  const root = repo();
  record(root, { pattern: 'a', piece: 'p', where: 'w', scope: 'local' });
  write(root, 'body.md', 'x');
  const r = run('friction/send-feedback.mjs', { args: ['send', '--items', 'FF-1', '--title', 'T', '--body-file', 'body.md'], cwd: root });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /FF-1 is local/);
});

test('prefilled links stay under the length browsers accept', () => {
  const link = issueLink('vitor-mori/zero-friction', 'T', 'x'.repeat(20000));
  assert.ok(link.length <= 7000);
  assert.match(decodeURIComponent(link), /truncated/);
});
