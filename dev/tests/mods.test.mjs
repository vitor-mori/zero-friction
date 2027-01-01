import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PLUGIN, repo, write, git, run, tmp } from './helpers.mjs';
import { ITEMS, isOn, tokens, timeLeft, rows, layout, SEP, limitsOf, nextView, modelColor, effortColor, effortOf, failures, suggestion, contextOf, contextRows, branchText, COVERED } from '../../hooks/mods/format.mjs';
import { topCommands, historyFile } from '../../scripts/mods/top-commands.mjs';
import { facts, effort } from '../../scripts/mods/facts.mjs';

const json = (rel) => JSON.parse(fs.readFileSync(path.join(PLUGIN, rel), 'utf8'));
const DAY = 86400000;
const said = (given, columns = 200, maxRows = 2) => layout(rows({ options: {}, now: 0, ...given }), columns, maxRows).map((l) => l.map((p) => p.cells.map((c) => c.text).join('')).join(SEP));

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
  const usage = { context: { window: 200, tokens: 100 }, rateLimits: [{ kind: 'five_hour', percentUsed: 10 }], cost: { usd: 2 } };
  assert.deepEqual(said({ options: { mods_usage: false }, usage }), ['Context █████░░░░░ 100/200 50%']);
  assert.deepEqual(said({ options: { mods_cost: true }, usage }), ['5h █░░░░░░░░░ 10%' + SEP + 'Context █████░░░░░ 100/200 50%', 'Cost ~$2.00']);
  assert.deepEqual(said({ usage: undefined }), [], 'no figure is never a zero');
});

test('limits are green, yellow from 75%, red from 90%, and the figure and its color agree', () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const at = (percentUsed) => { const cells = layout(rows({ options: {}, usage: { rateLimits: [{ kind: 'five_hour', percentUsed, resetsAt: '2027-01-01T01:05:00Z' }] }, now }), 200)[0][0].cells; const i = cells.findIndex((c) => /%$/.test(c.text)); return [cells[i].text, cells[i].color, cells[1].color, cells.at(-1).text]; };
  assert.deepEqual(at(74), ['74%', 'success', 'success', ' ↻ 1h 05m']);
  assert.deepEqual(at(74.6).slice(0, 2), ['75%', 'warning']);
  assert.deepEqual(at(89.6).slice(0, 2), ['90%', 'error']);
});

test('model and effort share one scale, from light to heavy', () => {
  assert.deepEqual(['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-fable-5-2', 'other', undefined].map(modelColor), ['success', 'suggestion', 'warning', 'claude', undefined, undefined]);
  assert.deepEqual(['low', 'medium', 'high', 'xhigh', 'max', undefined].map(effortColor), ['success', 'suggestion', 'warning', 'claude', 'error', undefined]);
  assert.deepEqual(said({ model: 'claude-opus-5-6' }), ['Model opus-5-6'], 'an effort not known is no empty label');
  assert.deepEqual(said({ model: 'claude-haiku-5-5', effort: 'none' }), ['Model haiku-5-5']);
});

test('a press on the agents goes through the ones running and back to the main session', () => {
  const agents = [{ id: 'a' }, { id: 'b' }];
  assert.deepEqual([nextView(agents), nextView(agents, 'a'), nextView(agents, 'b'), nextView([], 'gone')], [{ agentId: 'a' }, { agentId: 'b' }, {}, {}]);
  assert.deepEqual(['a', 'b'].map((viewed) => said({ agents, viewed })), [['Next agent'], ['Back to the main session']], 'the label says where the press goes');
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
});

test('the context share is measured against the window /context uses, when known', () => {
  const m = { window: 1e6, max: 400000, used: 43000 };
  assert.deepEqual(contextOf({ tokens: 45000, window: 1e6 }, m), { used: 45000, max: 400000, percent: 11 });
  assert.equal(contextOf({ tokens: 45000, window: 1e6 }, null).percent, 5);
  assert.deepEqual(contextOf({ window: 1e6 }, m), { used: 43000, max: 400000, percent: 11 }, 'before the first reply: the estimate');
  assert.equal(contextOf({ tokens: 3e5, window: 1e6 }, { window: 2e5, max: 2e5, used: 1 }).percent, 30, 'the model was switched');
  assert.equal(contextOf({ window: 1e6 }, null), null);
  const list = contextRows({ categories: [{ name: 'A', tokens: 1, kind: 'used' }, { name: 'Free space', tokens: 9, kind: 'free' }, { name: 'B', tokens: 2, kind: 'used' }] });
  assert.deepEqual(list.map((r) => r.name), ['B', 'A']);
});

test('a narrow window loses bars, then labels, then whole parts; the limits, the context and the failures stay longest', () => {
  const given = { usage: { rateLimits: [{ kind: 'five_hour', percentUsed: 42, resetsAt: '1970-01-01T01:00:00Z' }], context: { window: 200000, tokens: 126000 }, cost: { usd: 1 } }, options: { mods_cost: true }, facts: { branch: 'main', delivery: { id: 'DEV-9', done: 1, total: 3, pendingDecisions: 1, more: 0 } }, failed: ['chrome-devtools-mcp', 'context-mode-server (MCP)'], model: 'claude-opus-5-6', effort: 'high' };
  assert.deepEqual(said(given), ['chrome-devtools-mcp, context-mode-server (MCP) failed to load │ 5h ████░░░░░░ 42% ↻ 1h 00m │ Context ██████░░░░ 126k/200k 63%', 'Branch main │ Model opus-5-6 │ Effort high │ Delivery DEV-9 1/3, 1 to decide │ Cost ~$1.00']);
  assert.deepEqual(said(given, 48), ['2 failed │ 5h 42% │ ctx 63%', 'main │ opus-5-6 │ high │ DEV-9 1/3, 1 to decide']);
  assert.equal(said(given, 200, 1).length, 1);
  for (let w = 1; w < 200; w += 7) for (const l of said(given, w)) assert.ok([...l].length <= w, `${w}: ${l}`);
});

test('failures: plugins marked failed and the failed MCP servers plugins bring', () => {
  assert.deepEqual(failures([{ name: 'a', state: 'failed' }, { name: 'b', state: 'disabled' }], [{ name: 's', scope: 'plugin', state: 'failed' }, { name: 'mine', scope: 'user', state: 'failed' }]), ['a', 's (MCP)']);
  assert.deepEqual(failures(undefined, undefined), [], 'an older Claude Code has neither list');
});

test('one suggestion a week at most, never the same command twice, and only for a command run often', () => {
  const now = 100 * DAY; const commands = [{ name: 'usage', count: 40 }, { name: 'to-spec', count: 20 }, { name: 'rare', count: 3 }];
  const ask = (seen, options = {}) => suggestion({ options, commands, seen, now });
  assert.match(ask(undefined).text, /line above the prompt already shows its main figures/);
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

test('effort: what the settings hold for the model, the later file first, and default when nothing does', () => {
  const root = repo({}); const user = tmp();
  write(user, 'settings.json', JSON.stringify({ effortLevel: 'low', modelSettings: { 'claude-opus-5-6': { effortLevel: 'high' } } }));
  const env = { CLAUDE_CONFIG_DIR: user };
  assert.equal(effortOf(effort(root, env), 'claude-opus-5-6[1m]'), 'high');
  assert.equal(effortOf(effort(root, env), 'claude-haiku-5-5'), 'low');
  write(root, '.claude/settings.local.json', JSON.stringify({ modelSettings: { 'claude-opus-5-6': { effortLevel: 'max' } } }));
  assert.equal(effortOf(effort(root, env), 'claude-opus-5-6'), 'max');
  assert.equal(effortOf(effort(root, { ...env, CLAUDE_CODE_EFFORT_LEVEL: 'medium' }), 'claude-opus-5-6'), 'medium');
  assert.equal(effortOf(effort(tmp(), { CLAUDE_CONFIG_DIR: tmp() }), 'claude-opus-5-6'), 'default');
  assert.equal(effortOf(effort(root, { ...env, CLAUDE_CODE_EFFORT_LEVEL: 'auto' }), 'claude-opus-5-6'), 'default');
  assert.equal(effortOf(undefined, 'x'), undefined, 'not read yet');
});

test('limits Claude Code does not know yet come from the last reading, until they reset', () => {
  const now = Date.parse('2027-01-01T00:00:00Z'); const at = (h) => new Date(now + h * 3600000).toISOString();
  const saved = [{ kind: 'seven_day', percentUsed: 29, resetsAt: at(16) }, { kind: 'five_hour', percentUsed: 80, resetsAt: at(-1) }];
  const live = [{ kind: 'five_hour', percentUsed: 2, resetsAt: at(4) }];
  const line = (given) => said({ limits: limitsOf(given, saved, now), now });
  assert.deepEqual(line([]), ['7d ███░░░░░░░ ~29% ↻ 16h 00m'], 'the 5-hour one has reset since');
  assert.deepEqual(line(live), ['5h █░░░░░░░░░ 2% ↻ 4h 00m' + SEP + '7d ███░░░░░░░ ~29% ↻ 16h 00m']);
  assert.deepEqual(limitsOf([{ ...live[0], resetsAt: at(-1) }], [], now), [], 'a window past its reset');
  assert.deepEqual(limitsOf(undefined, undefined, now), []);
});
