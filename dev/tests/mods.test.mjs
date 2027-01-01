import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PLUGIN, repo, write, git, run, tmp } from './helpers.mjs';
import { ITEMS, isOn, tokens, timeLeft, parts, fit, failures, rowsOf, suggestion, contextPercent, contextRows, branchText, COVERED } from '../../hooks/mods/format.mjs';
import { topCommands, historyFile } from '../../scripts/mods/top-commands.mjs';
import { facts } from '../../scripts/mods/facts.mjs';

const json = (rel) => JSON.parse(fs.readFileSync(path.join(PLUGIN, rel), 'utf8'));
const DAY = 86400000;

test('the hooks module stays out of hooks.json: Codex drops every hook of a file with a `modules` key', () => {
  assert.equal(json('hooks/hooks.json').modules, undefined);
  assert.equal(json('.claude-plugin/plugin.json').hooks, './hooks/mods.json');
  assert.equal(json('.codex-plugin/plugin.json').hooks, undefined);
  for (const m of json('hooks/mods.json').modules) assert.ok(fs.existsSync(path.join(PLUGIN, 'hooks', m)), m);
  assert.equal(json('hooks/mods.json').hooks, undefined, 'command hooks belong in hooks.json, which Codex reads too');
});

test('each item has a boolean userConfig field with the same default, and no field is left without an item', () => {
  const fields = Object.entries(json('.claude-plugin/plugin.json').userConfig).filter(([k]) => k.startsWith('mods_'));
  assert.deepEqual(fields.map(([k]) => k).sort(), ITEMS.map((i) => i.key).sort());
  for (const [k, f] of fields) { assert.equal(f.type, 'boolean'); assert.equal(f.default, ITEMS.find((i) => i.key === k).on, k); }
  for (const item of Object.values(COVERED)) assert.ok(ITEMS.some((i) => i.key === item));
});

test('an item off is left out, and one never set follows its default', () => {
  assert.equal(isOn({}, 'mods_usage'), true);
  assert.equal(isOn({}, 'mods_cost'), false);
  assert.equal(isOn({ mods_usage: false }, 'mods_usage'), false);
  const usage = { context: { percent: 50 }, rateLimits: [{ kind: 'five_hour', percentUsed: 10 }], cost: { usd: 2 } };
  assert.deepEqual(parts({ options: { mods_usage: false }, usage, now: 0 }).map((p) => p.text), ['ctx 50%']);
  assert.deepEqual(parts({ options: { mods_cost: true }, usage, now: 0 }).map((p) => p.text), ['5h 10%', 'ctx 50%', '~$2.00']);
  assert.deepEqual(parts({ options: {}, usage: undefined, now: 0 }), [], 'no figure is never a zero');
});

test('limits turn to warning at 75% and error at 90%, and only then say when they reset', () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const at = (percentUsed) => parts({ options: {}, usage: { rateLimits: [{ kind: 'five_hour', percentUsed, resetsAt: '2027-01-01T01:05:00Z' }] }, now })[0];
  assert.deepEqual(at(74), { key: 'mods_usage', text: '5h 74%', color: undefined });
  assert.deepEqual(at(75), { key: 'mods_usage', text: '5h 75% (1h 05m)', color: 'warning' });
  assert.equal(at(90).color, 'error');
  assert.deepEqual([at(89.6).text, at(89.6).color, at(74.6).text], ['5h 90% (1h 05m)', 'error', '5h 75% (1h 05m)'], 'the figure and the color agree');
});

test('figures read short', () => {
  assert.deepEqual([tokens(975), tokens(44600), tokens(999600), tokens(1e6), tokens(undefined)], ['975', '45k', '1M', '1M', '?']);
  assert.equal(timeLeft('1970-01-03T03:00:00Z', 0), '2d 3h');
  assert.equal(timeLeft('1970-01-01T00:12:00Z', 0), '12m');
  assert.equal(timeLeft(undefined, 0), '');
  assert.equal(timeLeft('1969-01-01T00:00:00Z', 0), '');
  assert.equal(branchText({ branch: 'DEV-9', worktree: 'DEV-9' }), 'DEV-9 (worktree)');
  assert.equal(branchText({ branch: 'DEV-9', worktree: 'clear' }), 'DEV-9 (worktree clear)');
  assert.equal(branchText({ branch: null, worktree: null }), '');
  assert.deepEqual([rowsOf(null), rowsOf('a'), rowsOf('a\nb\n')], [0, 1, 2]);
});

test('the context share is measured against the window /context uses, when known', () => {
  assert.equal(contextPercent({ tokens: 45000, percent: 5, window: 1e6 }, { window: 1e6, tokens: 400000 }), 11);
  assert.equal(contextPercent({ tokens: 45000, percent: 5 }, null), 5);
  assert.equal(contextPercent({ window: 1e6 }, { window: 1e6, tokens: 400000 }), undefined, 'before the first reply');
  assert.equal(contextPercent({ tokens: 3e5, percent: 30, window: 1e6 }, { window: 2e5, tokens: 2e5 }), 30, 'the model was switched');
  const rows = contextRows({ categories: [{ name: 'A', tokens: 1, kind: 'used' }, { name: 'Free space', tokens: 9, kind: 'free' }, { name: 'B', tokens: 2, kind: 'used' }] });
  assert.deepEqual(rows.map((r) => r.name), ['B', 'A']);
});

test('the line drops whole parts from the end when it does not fit', () => {
  const list = [{ text: 'aaaa' }, { text: 'bbbb' }, { text: 'cc' }];
  assert.equal(fit(list, 100).length, 3);
  assert.equal(fit(list, 11).length, 2);
  assert.equal(fit(list, 10).length, 1);
  assert.equal(fit(list, 3).length, 0);
  const all = parts({ options: {}, usage: { rateLimits: [{ kind: 'five_hour', percentUsed: 42 }], context: { percent: 63 } }, facts: { branch: 'main' }, failed: ['chrome-devtools-mcp', 'context-mode-server (MCP)'], now: 0 });
  const said = (columns) => fit(all, columns).map((p) => p.text).join(' · ');
  assert.equal(said(48), '2 failed (/zf) · 5h 42% · ctx 63% · main', 'names give way to the limits and the context');
  assert.match(said(75), /^failed: chrome-devtools-mcp, context-mode-server \(MCP\) · 5h 42% · ctx 63%$/, 'the branch goes before the names');
});

test('failures: plugins marked failed and the failed MCP servers plugins bring', () => {
  assert.deepEqual(failures([{ name: 'a', state: 'failed' }, { name: 'b', state: 'disabled' }], [{ name: 's', scope: 'plugin', state: 'failed' }, { name: 'mine', scope: 'user', state: 'failed' }]), ['a', 's (MCP)']);
  assert.deepEqual(failures(undefined, undefined), [], 'an older Claude Code has neither list');
});

test('one suggestion a week at most, never the same command twice, and only for a command run often', () => {
  const now = 100 * DAY; const commands = [{ name: 'usage', count: 40 }, { name: 'to-spec', count: 20 }, { name: 'rare', count: 3 }];
  const ask = (seen, options = {}) => suggestion({ options, commands, seen, now });
  assert.match(ask(undefined).text, /line already shows its main figures/);
  assert.match(ask(undefined, { mods_usage: false }).text, /turn on "Plan limits/);
  assert.equal(ask({ at: now - DAY, commands: [] }), null);
  assert.match(ask({ at: now - 8 * DAY, commands: ['usage'] }).text, /make a mod for \/to-spec/);
  assert.equal(ask({ at: now - 8 * DAY, commands: ['usage', 'to-spec'] }), null);
});

test('top commands: names and counts only, recent ones, session commands left out', () => {
  const now = 100 * DAY;
  const line = (display, timestamp = now) => JSON.stringify({ display, timestamp, project: '/p' });
  const text = [line('/to-spec secret args'), line('/to-spec'), line('/usage '), line('/clear'), line('/old', now - 40 * DAY), line('fix /usage in the docs'), line('/home/me/file.txt is broken'), '{broken "/x"', ''].join('\n');
  assert.deepEqual(topCommands(text, { now }), [{ name: 'to-spec', count: 2 }, { name: 'usage', count: 1 }]);
  assert.equal(historyFile({ CLAUDE_CONFIG_DIR: '/c' }), path.join('/c', 'history.jsonl'));
  const dir = tmp(); // no history file
  const r = run('mods/top-commands.mjs', { args: ['--json'], env: { CLAUDE_CONFIG_DIR: dir } });
  assert.equal(r.code, 0); assert.deepEqual(r.json, []);
});

test('facts: the branch, the worktree and the delivery touched last in this checkout', () => {
  const root = repo({});
  assert.deepEqual(facts(root), { branch: 'main', worktree: null, delivery: null });
  const wt = path.join(tmp(), 'DEV-9');
  git(root, 'worktree', 'add', '-q', wt, '-b', 'feat/clear');
  write(wt, '.zero-friction/deliveries/DEV-9/plan.md', '# DEV-9 Clear button\n\n- [x] one\n- [ ] two\n\n## State\n\nNext step: write the test\nPending decisions: D1 which icon?\n');
  const f = facts(wt);
  assert.equal(f.branch, 'feat/clear'); assert.equal(f.worktree, 'DEV-9');
  assert.deepEqual(f.delivery, { id: 'DEV-9', title: 'Clear button', done: 1, total: 2, pendingDecisions: 1, next: 'write the test', more: 0 });
  const out = run('mods/facts.mjs', { args: ['--json'], cwd: tmp() });
  assert.equal(out.code, 0, 'outside git'); assert.equal(out.json.branch, null);
});
