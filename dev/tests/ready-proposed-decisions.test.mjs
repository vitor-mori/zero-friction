import path from 'node:path';
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { repo, write, git, run } from './helpers.mjs';
import { proposedDecisions, isProposed } from '../../scripts/delivery/ready/proposed-decisions.mjs';

const CFG = { paths: { specs: 'docs/specs', decisions: 'docs/adr' } };

test('isProposed reads the Status line of the template and of other formats', () => {
  assert.equal(isProposed('# 1. X\n\nDate: 2027-01-01\nStatus: proposed\n'), true);
  assert.equal(isProposed('- **Status:** Proposto\n'), true);
  assert.equal(isProposed('Status: accepted\n\nSomeone proposed this.\n'), false);
});

test('proposedDecisions: records a spec of the delivery links, the plan names or the change edits, unless a Decided line keeps them', () => {
  const root = repo();
  write(root, 'docs/adr/0015-builder-i18n.md', '# 0015. Builder i18n\n\nStatus: proposed\n');
  write(root, 'docs/adr/0016-cache.md', '# 0016. Cache\n\nStatus: accepted\n');
  write(root, 'docs/adr/0017-ports.md', '# 0017. Ports\n\nStatus: proposed\n');
  write(root, 'docs/specs/builder/i18n/spec.md', '# i18n\n\n## Related\n\n- [0015](../../../adr/0015-builder-i18n.md)\n- [0016](../../../adr/0016-cache.md)\n');
  assert.deepEqual(proposedDecisions(root, CFG, { subjects: ['builder/i18n'] }), [{ adr: 'docs/adr/0015-builder-i18n.md', from: 'docs/specs/builder/i18n/spec.md' }]);
  assert.deepEqual(proposedDecisions(root, CFG, { files: ['docs/adr/0017-ports.md'] }), [{ adr: 'docs/adr/0017-ports.md', from: 'the change' }]);
  assert.deepEqual(proposedDecisions(root, CFG, { plan: 'Decisions: 0017-ports.md\n' }), [{ adr: 'docs/adr/0017-ports.md', from: 'the plan' }]);
  assert.deepEqual(proposedDecisions(root, CFG, { subjects: ['builder/i18n'], plan: 'Decided: 0015-builder-i18n stays proposed (Vitor, 2027-01-02)\n' }), []);
  assert.deepEqual(proposedDecisions(root, CFG, { subjects: ['ui/none'] }), [], 'a spec that does not exist');
});

test('ready.mjs names a proposed record the delivery\'s spec links as a check, and asks the person only about one the plan names', () => {
  const root = repo({ commands: { affectedChecks: [] }, files: { unitTests: false }, ...CFG });
  write(root, 'docs/adr/0015-builder-i18n.md', '# 0015. Builder i18n\n\nStatus: proposed\n');
  write(root, 'docs/specs/builder/i18n/spec.md', '# i18n\n\n## Related\n\n- [0015](../../../adr/0015-builder-i18n.md)\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base');
  git(root, 'checkout', '-q', '-b', 'd1');
  write(root, '.zero-friction/deliveries/d1/plan.md', '# d1 T\n\nSpecs: builder/i18n\nReason: r\n\n## Blocks\n\n### main\nFiles: src/**\n- [x] a (check: x)\n\n## State (updated at every stop)\n\nSummary: s\nPending decisions: none\nNext step: n\n');
  write(root, 'src/a.js', 'export const a = 1;\n');
  const r = run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] });
  const item = r.json.items.find((i) => i.kind === 'decision' && /0015/.test(i.what));
  assert.ok(item, JSON.stringify(r.json.items));
  assert.notEqual(item.owner, 'person', 'a record a spec only links does not bring the question back every delivery');
  assert.match(item.what, /still Status: proposed and docs\/specs\/builder\/i18n\/spec\.md links it/);
  write(root, '.zero-friction/deliveries/d1/plan.md', fs.readFileSync(path.join(root, '.zero-friction/deliveries/d1/plan.md'), 'utf8').replace('Reason: r', 'Reason: r\nDecisions: 0015-builder-i18n'));
  const asked = run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] }).json.items.find((i) => i.kind === 'decision' && /0015/.test(i.what));
  assert.equal(asked.owner, 'person');
  write(root, 'docs/adr/0015-builder-i18n.md', '# 0015. Builder i18n\n\nStatus: proposed\nKept proposed: Vitor, 2027-01-02\n');
  assert.equal(run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] }).json.items.find((i) => i.kind === 'decision' && /0015/.test(i.what)), undefined);
});
