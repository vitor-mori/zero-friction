import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp } from './helpers.mjs';
import { loadConfig } from '../../scripts/lib/config.mjs';
import { settingsOf, policy, issueKeyFrom, buildComment, planFacts, addRecord, readRecord } from '../../scripts/tracker/issue-updates.mjs';

const JIRA = { kind: 'jira', connection: 'mcp:atlassian', issuePattern: 'PRT-\\d+' };

test('issue updates: defaults ask, comment when implemented, link when the PR opens; bad actions dropped', () => {
  const s = settingsOf({});
  assert.equal(s.mode, 'ask');
  assert.deepEqual(s.on.implemented, ['comment']);
  assert.deepEqual(s.on.prOpened, ['link']);
  const o = settingsOf({ issueUpdates: { mode: 'loud', on: { start: ['status:In Progress', 'assign', 'delete', ''] } } });
  assert.equal(o.mode, 'ask', 'unknown mode falls back to ask');
  assert.deepEqual(o.on.start, ['status:In Progress', 'assign']);
});

test('policy: no tracker is off; auto counts only from the project file', () => {
  assert.equal(policy({}, null, 'implemented').mode, 'off');
  assert.deepEqual(policy({}, null, 'implemented').events.implemented, []);
  const home = tmp('zf-home-');
  write(home, 'config.json', JSON.stringify({ issueUpdates: { mode: 'auto', on: { merged: ['comment'] } } }));
  const fromUser = loadConfig(repo({ tracker: JIRA }), { userFile: path.join(home, 'config.json') });
  const p = policy(fromUser.config, fromUser.layers, 'merged');
  assert.equal(p.mode, 'ask', 'auto in the user file reads as ask');
  assert.match(p.notes.join(' '), /only in the project file/);
  assert.deepEqual(p.events.merged.map((a) => a.action), ['comment'], 'the user file still sets the events');
  const fromProject = loadConfig(repo({ tracker: JIRA, issueUpdates: { mode: 'auto' } }), { userFile: path.join(home, 'config.json') });
  assert.equal(policy(fromProject.config, fromProject.layers).mode, 'auto');
  const off = loadConfig(repo({ tracker: JIRA, issueUpdates: { mode: 'off' } }));
  assert.deepEqual(policy(off.config, off.layers, 'implemented').events.implemented, []);
});

test('issue key from links and text', () => {
  assert.equal(issueKeyFrom('https://acme.atlassian.net/browse/PRT-130', 'PRT-\\d+'), 'PRT-130');
  assert.equal(issueKeyFrom('https://acme.atlassian.net/jira/software/projects/PRT/boards/1?selectedIssue=PRT-7'), 'PRT-7');
  assert.equal(issueKeyFrom('https://github.com/acme/web/issues/42'), 'acme/web#42');
  assert.equal(issueKeyFrom('https://linear.app/acme/issue/ENG-12/title'), 'ENG-12');
  assert.equal(issueKeyFrom('faz a PRT-9 hoje', 'PRT-\\d+'), 'PRT-9');
  assert.equal(issueKeyFrom('nothing here'), null);
});

test('comment: built-in text in the specs language, template placeholders', () => {
  const pt = buildComment({ event: 'implemented', summary: 'Campo com borda nova.', items: ['Select usa a borda'], specs: ['components/select'], branch: 'delivery/PRT-1', lang: 'pt-BR' });
  assert.match(pt, /^\*\*Implementado\*\*/);
  assert.match(pt, /- Select usa a borda/);
  assert.match(pt, /Specs: components\/select/);
  assert.match(pt, /Branch: delivery\/PRT-1/);
  const en = buildComment({ event: 'prOpened', pr: 'https://x/pr/1', branch: 'delivery/PRT-1' });
  assert.match(en, /Pull request opened/);
  assert.match(en, /PR: https:\/\/x\/pr\/1/);
  assert.doesNotMatch(en, /Branch:/, 'the PR replaces the branch');
  assert.equal(buildComment({ event: 'merged', key: 'PRT-1', summary: 'ok', template: '{{key}}: {{summary}} {{unknown}}' }), 'PRT-1: ok {{unknown}}\n');
});

test('plan facts, record once, and the CLI', () => {
  const root = repo({ tracker: JIRA, languages: { specs: 'pt-BR' } });
  write(root, '.zero-friction/deliveries/PRT-130/plan.md', '# PRT-130 Borda nova\n\nSpecs: components/select, shared/form-field\nReason: contraste\n\n## Blocks\n\n### a\n- [x] Um (check: teste)\n- [ ] Dois (check: teste)\n\n### b\n- [x] Três\n');
  const f = planFacts(root, 'PRT-130');
  assert.equal(f.title, 'Borda nova');
  assert.deepEqual(f.specs, ['components/select', 'shared/form-field']);
  assert.deepEqual(f.items, ['Um', 'Três']);
  assert.deepEqual(planFacts(root, 'PRT-130', 'b').items, ['Três']);
  addRecord(root, 'PRT-130', { event: 'implemented', action: 'comment' });
  addRecord(root, 'PRT-130', { event: 'implemented', action: 'comment' });
  assert.equal(readRecord(root, 'PRT-130').length, 1, 'recorded once');
  assert.throws(() => addRecord(root, 'NOPE-1', { event: 'start', action: 'assign' }), /No delivery folder/);

  const p = run('tracker/issue-updates.mjs', { args: ['policy', '--event', 'implemented', '--id', 'PRT-130', '--json'], cwd: root });
  assert.equal(p.code, 0, p.stderr);
  assert.deepEqual(p.json.events.implemented, [{ action: 'comment', done: true }]);
  const c = run('tracker/issue-updates.mjs', { args: ['comment', '--event', 'implemented', '--key', 'PRT-130', '--id', 'PRT-130', '--summary', 'Pronto.'], cwd: root });
  assert.equal(c.code, 0, c.stderr);
  assert.match(c.stdout, /Implementado[\s\S]*Pronto\.[\s\S]*- Um[\s\S]*Specs: components\/select/);
  write(root, 'docs/issue-comment.md', 'Feito em {{key}}:\n{{items}}\n');
  const cfg = JSON.parse(fs.readFileSync(path.join(root, '.zero-friction/config.json'), 'utf8'));
  cfg.issueUpdates = { commentTemplate: 'docs/issue-comment.md' };
  write(root, '.zero-friction/config.json', JSON.stringify(cfg));
  assert.equal(run('tracker/issue-updates.mjs', { args: ['comment', '--event', 'implemented', '--key', 'PRT-130', '--id', 'PRT-130'], cwd: root }).stdout, 'Feito em PRT-130:\n- Um\n- Três\n');
  assert.equal(run('tracker/issue-updates.mjs', { args: ['key', 'https://acme.atlassian.net/browse/PRT-77'], cwd: root }).stdout.trim(), 'PRT-77');
  assert.equal(run('tracker/issue-updates.mjs', { args: ['policy', '--event', 'later'], cwd: root }).code, 2);
  const r = run('tracker/issue-updates.mjs', { args: ['record', '--id', 'PRT-130', '--event', 'prOpened', '--action', 'link'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readRecord(root, 'PRT-130').length, 2);
});

test('config schema accepts issueUpdates and rejects an unknown action', () => {
  const ok = repo({ tracker: JIRA, issueUpdates: { mode: 'auto', on: { start: ['status:Em andamento', 'assign'], merged: ['comment'] } } });
  assert.equal(run('config/config.mjs', { args: ['validate'], cwd: ok }).code, 0);
  const bad = repo({ tracker: JIRA, issueUpdates: { on: { start: ['delete'] } } });
  assert.notEqual(run('config/config.mjs', { args: ['validate'], cwd: bad }).code, 0);
});
