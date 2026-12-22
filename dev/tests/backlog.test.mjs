import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git } from './helpers.mjs';
import { loadConfig } from '../../scripts/lib/config.mjs';
import { addItem, listItems, linkItem, startItem, dropItem, parseItem } from '../../scripts/delivery/backlog.mjs';
import { initDelivery } from '../../scripts/delivery/init-delivery.mjs';
import { closePlan } from '../../scripts/delivery/close-plan.mjs';

test('backlog: add, list, link an issue, start a delivery from it, close deletes the item', () => {
  const root = repo({});
  const { config } = loadConfig(root);
  const a = addItem(root, config, 'date-picker', 'Date picker', { specs: ['components/date-picker'], reason: 'forms need dates', date: '2026-12-22' });
  assert.equal(a.file, 'docs/backlog/date-picker.md');
  const text = fs.readFileSync(path.join(root, a.file), 'utf8');
  assert.match(text, /^Issue: -$/m);
  assert.doesNotMatch(text, /\{\{/, 'no placeholder left');
  let items = listItems(root, config);
  assert.equal(items.length, 1);
  assert.equal(items[0].issue, '');
  assert.deepEqual(items[0].specs, ['components/date-picker']);
  linkItem(root, config, 'date-picker', 'DEV-1339');
  assert.equal(listItems(root, config)[0].issue, 'DEV-1339');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'plan for later');
  const s = startItem(root, config, 'date-picker', ['picker']);
  assert.equal(s.delivery, 'DEV-1339', 'the issue key names the delivery');
  const plan = fs.readFileSync(path.join(root, '.zero-friction/deliveries/DEV-1339/plan.md'), 'utf8');
  assert.match(plan, /^Backlog: docs\/backlog\/date-picker\.md$/m);
  assert.match(plan, /^Reason: forms need dates$/m);
  const r = closePlan(root, config, 'DEV-1339', { force: true });
  assert.equal(r.backlog, 'docs/backlog/date-picker.md');
  assert.ok(!fs.existsSync(path.join(root, 'docs/backlog/date-picker.md')), 'the item goes with the delivery');
  assert.match(git(root, 'status', '--porcelain'), /^D  docs\/backlog\/date-picker\.md/m, 'the deletion is staged');
});

test('backlog: park an open delivery or keep an older plan file; ids and duplicates checked', () => {
  const root = repo({});
  const { config } = loadConfig(root);
  initDelivery(root, config, 'outline-border', 'Outline border', ['components/text-field'], ['main'], 'contrast');
  const p = addItem(root, config, 'outline-border', 'Outline border', { from: 'outline-border', park: true });
  assert.ok(p.parked);
  assert.ok(!fs.existsSync(path.join(root, '.zero-friction/deliveries/outline-border')));
  const item = fs.readFileSync(path.join(root, p.file), 'utf8');
  assert.match(item, /^Origin: parked open delivery outline-border$/m);
  assert.match(item, /## Plan as it was written[\s\S]*### main/);
  write(root, 'old/plans/search.md', '# Search\n\n- [ ] add search to the select\n');
  const o = addItem(root, config, 'select-search', 'Select search', { from: 'old/plans/search.md', origin: 'migration of old/plans' });
  assert.match(fs.readFileSync(path.join(root, o.file), 'utf8'), /add search to the select/);
  assert.equal(parseItem(fs.readFileSync(path.join(root, o.file), 'utf8')).items.open, 1);
  assert.throws(() => addItem(root, config, 'select-search', 'again'), /already exists/);
  assert.throws(() => addItem(root, config, '../x', 'bad'), /Invalid id/);
  assert.equal(dropItem(root, config, 'select-search'), 'docs/backlog/select-search.md');
  assert.equal(listItems(root, config).length, 1);
});

test('backlog CLI and the session start line', () => {
  const root = repo({ paths: { backlog: 'planning/later' } });
  assert.equal(run('delivery/backlog.mjs', { args: ['list'], cwd: root }).stdout.trim(), 'Nothing planned for later.');
  const a = run('delivery/backlog.mjs', { args: ['add', 'icons', 'Icon set', '--issue', 'DEV-5', '--specs', 'foundations/icons'], cwd: root });
  assert.equal(a.code, 0, a.stderr);
  assert.ok(fs.existsSync(path.join(root, 'planning/later/icons.md')));
  assert.match(run('delivery/backlog.mjs', { args: ['list'], cwd: root }).stdout, /icons Icon set — DEV-5, specs foundations\/icons/);
  assert.match(run('delivery/status.mjs', { cwd: root }).stdout, /1 item\(s\) planned for later/);
  const ctx = run('hooks/session-start.mjs', { input: { cwd: root } }).json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /1 item\(s\) planned for later in planning\/later \(not open work/);
  assert.doesNotMatch(ctx, /STALE/);
});
