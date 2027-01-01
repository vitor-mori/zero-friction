// What stands between a delivery and "ready": the theme switch and evidence completeness, new files without a folder
// or test, History rows that a spec edit must carry, and ready.mjs with its exit-gate note and push hold.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp, PLUGIN, DATA } from './helpers.mjs';
import { evidenceSettings, themeUrl, themeValue, applyTheme } from '../../scripts/lib/evidence.mjs';
import { sameThemeWidths } from '../../scripts/evidence/shoot.mjs';
import { checkEvidence } from '../../scripts/evidence/check.mjs';
import { exportsCode } from '../../scripts/checks/new-units.mjs';
import { addedProps } from '../../scripts/delivery/records.mjs';
import { historyRows, planRowParts } from '../../scripts/delivery/close-plan.mjs';
import { markReviewed, reviewedAt } from '../../scripts/delivery/ready.mjs';

test('theme switch: media by default; class, attribute and query modes; invalid falls back', async () => {
  assert.deepEqual(evidenceSettings({}).themeSwitch, { by: 'media', target: 'html', name: 'data-theme', values: {}, param: '' });
  assert.equal(evidenceSettings({ evidence: { themeSwitch: { by: 'css' } } }).themeSwitch.by, 'media');
  const cls = evidenceSettings({ evidence: { themeSwitch: { by: 'class', target: 'body', values: { dark: 'dark-theme' } } } }).themeSwitch;
  assert.equal(themeValue('dark', cls), 'dark-theme');
  assert.equal(themeValue('light', cls), '', 'no class for light unless given');
  const q = { by: 'query', param: 'globals=theme:{theme}', values: {} };
  assert.equal(themeUrl('http://h/iframe.html?id=a--b&viewMode=story', 'dark', q), 'http://h/iframe.html?id=a--b&viewMode=story&globals=theme:dark');
  assert.equal(themeUrl('http://h/page#x', 'light', q), 'http://h/page?globals=theme:light#x');
  assert.equal(themeUrl('http://h/p', 'dark', { by: 'media' }), 'http://h/p');
  const calls = [];
  const page = { evaluate: async (_fn, arg) => calls.push(arg), waitForTimeout: async () => {} };
  await applyTheme(page, 'dark', cls);
  await applyTheme(page, 'dark', { by: 'media' });
  assert.equal(calls.length, 1, 'media needs nothing in the page');
  assert.deepEqual({ by: calls[0].by, target: calls[0].target, value: calls[0].value }, { by: 'class', target: 'body', value: 'dark-theme' });
  assert.ok(calls[0].all.includes('dark-theme'), 'other theme classes are taken off first');
});

function evidenceFolder(files) {
  const dir = tmp('zf-ev-');
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), bytes);
  return dir;
}
const S = evidenceSettings({ evidence: { viewports: [375], themes: ['light', 'dark'] } });

test('evidence check: no before, missing theme, no pair, no note, same light and dark, before equal to after', () => {
  const dark = evidenceFolder({ 'after--btn--375--light.png': 'A', 'after--btn--375--dark.png': 'A' });
  assert.deepEqual(sameThemeWidths(fs.readdirSync(dark).map((f) => path.join(dark, f))), [375]);
  const r = checkEvidence(dark, S, { visual: true });
  const by = (rx) => r.items.find((i) => rx.test(i.what));
  assert.equal(by(/no before shots/).status, 'missing');
  assert.equal(by(/light and dark are the same image in all/).status, 'missing');
  assert.match(by(/light and dark/).fix, /themeSwitch/);
  assert.equal(by(/no note/).status, 'missing');
  assert.equal(checkEvidence(tmp('zf-ev-'), S, { visual: true }).items[0].what, 'no screenshots for a visual change');
  assert.equal(checkEvidence(tmp('zf-ev-'), S).items.length, 0, 'nothing visual, nothing owed');

  const full = evidenceFolder({
    'before--btn--375--light.png': 'B1', 'before--btn--375--dark.png': 'B2', 'after--btn--375--light.png': 'A1', 'after--btn--375--dark.png': 'B2',
    'pair--btn--375--light.png': 'P', 'note.md': '#', 'script.json': '{}',
    'after--chip--375--light.png': 'C1', 'after--chip--375--dark.png': 'C2',
  });
  const f = checkEvidence(full, S, { visual: true });
  const items = Object.fromEntries(f.items.map((i) => [i.what, i.status]));
  assert.equal(items['btn: 1 before/after pair(s) not composed'], 'missing');
  assert.equal(items['chip: no before shots'], 'check', 'another story has its before: this one may be new');
  assert.equal(items['before and after are the same image: after--btn--375--dark.png'], 'check');
  assert.equal(items['a video script was written but there is no video'], 'missing');
  assert.equal(Object.keys(items).some((k) => k.startsWith('light and dark are the same image in all')), false);
});

function units(cfg = {}) {
  const root = repo({ commands: { affectedChecks: [] }, ...cfg });
  write(root, 'libs/ui/select/select.component.ts', 'export class Select {}\n');
  write(root, 'libs/ui/select/select.component.spec.ts', 'test\n');
  write(root, 'libs/ui/big.ts', `${'x\n'.repeat(5)}`);
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'ui');
  git(root, 'checkout', '-q', '-b', 'work');
  return root;
}

test('new units: loose helper and type, helper without its test, a new folder is fine, line limits', () => {
  assert.equal(exportsCode('export interface A {}\nexport type B = 1;\n', 'a.ts'), false);
  assert.equal(exportsCode('export function f() {}\n', 'a.ts'), true);
  const root = units({ files: { maxLines: { 'libs/**/*.ts': 4 } } });
  write(root, 'libs/ui/select/format-helpers.ts', 'export function fmt() {}\n');
  write(root, 'libs/ui/select/select.types.ts', 'export interface Opt { a: 1 }\n');
  write(root, 'libs/ui/select/option-types.ts', 'export type Opt = 1;\n');
  write(root, 'libs/ui/select/parse/parse.ts', 'export const parse = 1;\n');
  write(root, 'libs/ui/select/parse/parse.spec.ts', 'test\n');
  write(root, 'libs/ui/select/select.component.ts', 'export class Select {}\n'.repeat(6));
  const r = run('checks/new-units.mjs', { cwd: root, args: ['--json'] });
  assert.equal(r.code, 1);
  const k = Object.fromEntries(r.json.items.map((i) => [`${i.kind}|${i.file}`, i.status]));
  assert.equal(k['loose|libs/ui/select/format-helpers.ts'], 'missing');
  assert.equal(k['no test|libs/ui/select/format-helpers.ts'], 'missing');
  assert.equal(k['loose|libs/ui/select/option-types.ts'], 'missing', 'a loose type too');
  assert.equal(k['no test|libs/ui/select/option-types.ts'], undefined, 'types only need no test');
  assert.equal(k['loose|libs/ui/select/select.types.ts'], undefined, 'named after its folder');
  assert.equal(k['loose|libs/ui/select/parse/parse.ts'], undefined, 'a new folder of its own');
  assert.equal(k['no test|libs/ui/select/parse/parse.ts'], undefined);
  assert.equal(k['too long|libs/ui/select/select.component.ts'], 'missing');
  write(root, 'libs/ui/big.ts', 'x\n'.repeat(6));
  assert.equal(run('checks/new-units.mjs', { cwd: root, args: ['--json'] }).json.items.find((i) => i.file === 'libs/ui/big.ts').status, 'check', 'already over before the change');
});

test('records: a spec edit with no new History row is missing; a row without the issue key is a check; the same row in two specs too', () => {
  const root = repo({ gitHost: { baseBranch: 'main', kind: 'none', mode: 'branch-only' }, paths: { specs: 'docs/specs' }, commands: { affectedChecks: [] } });
  const spec = (n) => `# ${n}\n\n## API\n\n- \`label\`\n\n## History\n\n| Data | Mudança | Motivo | Issue |\n|---|---|---|---|\n`;
  write(root, 'libs/ui/select/select.component.ts', 'export class Select {}\n');
  write(root, 'libs/ui/chip/chip.component.ts', 'export class Chip {}\n');
  write(root, 'docs/specs/components/select/spec.md', spec('select'));
  write(root, 'docs/specs/components/chip/spec.md', spec('chip'));
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
  git(root, 'checkout', '-q', '-b', 'ACME-100-editor');
  write(root, 'libs/ui/select/select.component.ts', 'export class Select {\n  @Input() label = "";\n  placement = input<string>("top");\n}\n');
  write(root, 'libs/ui/chip/chip.component.ts', 'export class Chip { x = 1; }\n');
  write(root, 'docs/specs/components/select/spec.md', spec('select').replace('## API', 'Intro changed.\n\n## API'));
  let r = run('delivery/records.mjs', { cwd: root, args: ['--json'] }).json;
  const item = (kind, file) => r.items.find((i) => i.kind === kind && i.file === file);
  assert.equal(item('spec', 'docs/specs/components/select/spec.md').status, 'missing');
  assert.match(item('spec', 'docs/specs/components/select/spec.md').why, /no new row/);
  assert.match(item('spec property', 'docs/specs/components/select/spec.md').why, /placement/);
  assert.doesNotMatch(item('spec property', 'docs/specs/components/select/spec.md').why, /label/, 'the spec names label already');
  const row = '| 2026-12-25 | Editor visual | pedido | - |\n';
  write(root, 'docs/specs/components/select/spec.md', spec('select') + row);
  write(root, 'docs/specs/components/chip/spec.md', spec('chip') + row);
  r = run('delivery/records.mjs', { cwd: root, args: ['--json'] }).json;
  assert.equal(item('spec', 'docs/specs/components/select/spec.md').status, 'check');
  assert.match(item('spec', 'docs/specs/components/select/spec.md').why, /ACME-100/);
  assert.equal(r.items.find((i) => i.kind === 'history text').status, 'check');
  write(root, 'docs/specs/components/select/spec.md', `${spec('select')}| 2026-12-25 | Placement | pedido | ACME-100 |\n`);
  r = run('delivery/records.mjs', { cwd: root, args: ['--json'] }).json;
  assert.equal(item('spec', 'docs/specs/components/select/spec.md').status, 'present');
  assert.deepEqual(addedProps(['  @property({ type: String }) variant = "a";', '  @Output() changed = new EventEmitter();', '  value = model(0);']), ['variant', 'changed', 'value']);
});

test('records: a component with no spec at all is named; a visible change in a library asks for the release summary', () => {
  const root = repo({ gitHost: { baseBranch: 'main', kind: 'none', mode: 'branch-only' }, paths: { specs: 'docs/specs' }, commands: { affectedChecks: [] },
    projects: [{ name: 'ui', path: 'libs/ui', type: 'library' }] });
  write(root, 'libs/ui/badge/badge.component.ts', 'export class Badge {}\n');
  write(root, 'libs/ui/RELEASE-SUMMARY.md', '# Next\n');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
  git(root, 'checkout', '-q', '-b', 'work');
  write(root, 'libs/ui/badge/badge.component.ts', 'export class Badge { round = true; }\n');
  const r = run('delivery/records.mjs', { cwd: root, args: ['--json'] }).json;
  const s = r.items.find((i) => i.kind === 'spec');
  assert.equal(s.status, 'check');
  assert.match(s.file, /<area>\/badge\/spec\.md/);
  assert.equal(r.items.find((i) => i.kind === 'release summary').status, 'check');
});

test('close-plan: one row per spec from its own lines; rows that say the same are marked', () => {
  const parts = planRowParts('Issue: ACME-100\nChange (components/select): placement\nReason (components/select): pedido do editor\n');
  const d = { id: 'editor-visual', title: 'Editor visual', reason: 'pedido', state: {}, specs: ['components/select', 'components/chip'], ...parts };
  const rows = historyRows(d, '2026-12-25', {});
  assert.deepEqual(rows[0].row, ['2026-12-25', 'placement', 'pedido do editor', 'ACME-100']);
  assert.deepEqual(rows[1].row, ['2026-12-25', 'Editor visual', 'pedido', 'ACME-100']);
  assert.equal(rows.some((x) => x.same), false);
  assert.equal(historyRows({ ...d, specChanges: {}, specReasons: {} }, 'd', {}).every((x) => x.same), true);
});

const PLAN = (items, extra = '') => `# editor-visual Editor visual\n\nSpecs: components/select\nReason: pedido\n\n## Blocks\n\n### main\n${items}\n${extra}\n## State (updated at every stop)\n\nSummary: s\nPending decisions: none\nNext step: n\n`;

test('ready: open items, a break without its recorded OK, no review; then ready once done, decided and reviewed', async () => {
  const root = repo({ commands: { affectedChecks: [], fullCheck: [{ name: 'ok', run: 'node -e "0"' }] }, files: { unitTests: false } });
  git(root, 'checkout', '-q', '-b', 'editor-visual');
  const dir = '.zero-friction/deliveries/editor-visual';
  write(root, `${dir}/plan.md`, PLAN('- [ ] a (check: x)\n- [x] b (check: y)'));
  write(root, `${dir}/main.md`, '# Block: main\n\nStatus: done\nPublic API changed: yes, removes `old`\nPending decisions: none\n');
  write(root, 'src/a.js', 'export const a = 1;\n');
  let r = run('delivery/ready.mjs', { cwd: root, args: ['editor-visual', '--json'] });
  assert.equal(r.code, 1);
  const kinds = r.json.items.map((i) => `${i.kind}: ${i.what}`).join('\n');
  assert.match(kinds, /plan: 1 of 2 item\(s\) still open/);
  assert.match(kinds, /decision: a block changed the public API/);
  assert.match(kinds, /review: no final review recorded/);

  const gate = { cwd: root, session_id: `ready-${Date.now()}`, hook_event_name: 'Stop' };
  process.env.CLAUDE_PLUGIN_DATA = DATA;
  (await import('../../scripts/lib/session-work.mjs')).recordWrite(gate.session_id, null, [path.join(root, 'src/a.js')]);
  const first = run('hooks/exit-gate.mjs', { input: gate });
  assert.match(first.json?.reason || '', /Delivery editor-visual is not ready yet[\s\S]*ready\.mjs" editor-visual/);
  assert.equal(run('hooks/exit-gate.mjs', { input: gate }).stdout, '', 'once per delivery and session');

  write(root, `${dir}/plan.md`, PLAN('- [x] a (check: x)\n- [x] b (check: y)', 'Decided: remover `old` é quebra → OK (Vitor, 2026-12-25)\n'));
  assert.match(run('delivery/ready.mjs', { cwd: root, args: ['reviewed', 'editor-visual', '--findings', '2'] }).stdout, /^Reviewed: \S+Z by reviewer, 2 finding\(s\)/);
  const plan = fs.readFileSync(path.join(root, dir, 'plan.md'), 'utf8');
  assert.match(plan, /## State[\s\S]*Next step: n\nReviewed: /, 'in the State section');
  assert.ok(reviewedAt(plan));
  r = run('delivery/ready.mjs', { cwd: root, args: ['editor-visual', '--json'] });
  assert.equal(r.json.items.find((i) => i.kind === 'full check')?.status, 'missing', 'uncommitted changes with no pass on their tree are not ready');
  assert.equal(run('checks/full-check.mjs', { cwd: root }).code, 0);
  r = run('delivery/ready.mjs', { cwd: root, args: ['editor-visual', '--json'] });
  assert.equal(r.code, 0, JSON.stringify(r.json));
  markReviewed(path.join(root, dir, 'plan.md'), { by: 'me' });
  assert.equal((fs.readFileSync(path.join(root, dir, 'plan.md'), 'utf8').match(/^Reviewed:/gm) || []).length, 1, 'replaced, not added twice');
});

test('ready.mjs names a spec or a decision record the change edits that the plan does not list', async () => {
  const { unlisted } = await import('../../scripts/delivery/ready.mjs');
  const cfg = { paths: { specs: 'docs/specs', decisions: 'docs/adr' } };
  const files = ['docs/specs/components/select/spec.md', 'docs/specs/components/chip/spec.md', 'docs/adr/0012-shared-border.md', 'docs/adr/README.md', 'libs/a.ts'];
  const u = unlisted(cfg, files, 'Specs: components/select\nDecisions: none\n', ['components/select']);
  assert.deepEqual(u.map((x) => x.what.split(',')[0]), ['the change edits the spec components/chip', 'the change edits the decision record docs/adr/0012-shared-border.md']);
  assert.deepEqual(unlisted(cfg, files, 'Specs: components/select, components/chip\nDecisions: 0012-shared-border.md\n', ['components/select', 'components/chip']), []);
});

test('ready.mjs wants the manual test list for a visible change, and new plans carry Limits and Manual test', async () => {
  const { manualTest } = await import('../../scripts/delivery/ready.mjs');
  const { renderPlan } = await import('../../scripts/delivery/init-delivery.mjs');
  const tpl = fs.readFileSync(path.join(PLUGIN, 'scripts/delivery/templates/plan.md'), 'utf8');
  const plan = renderPlan(tpl, 'd1', 'T', ['a/b'], ['main'], 'r');
  assert.match(plan, /^Limits: none$/m); assert.match(plan, /^## Manual test\n\n*$/m); assert.doesNotMatch(plan, /\{\{/);
  assert.deepEqual(manualTest(plan), []);
  assert.deepEqual(manualTest(`${plan}1. Storybook > Select: type free text, see it kept\n`), ['1. Storybook > Select: type free text, see it kept']);
  const root = repo({ commands: { affectedChecks: [], fullCheck: [] }, files: { unitFolders: false, unitTests: false }, ui: { storybookUrl: 'http://localhost:{port}' }, evidence: { visualChangeGlobs: ['**/*.scss'] } });
  git(root, 'checkout', '-q', '-b', 'v');
  const dir = path.join(root, '.zero-friction/deliveries/d1');
  write(root, '.zero-friction/deliveries/d1/plan.md', plan.replace('Limits: none', 'Limits: no Gemini key → tested with Claude (2026-12-27)'));
  write(root, 'src/a.scss', '.a { gap: 16px; }\n');
  // Two components' looks: one component's look alone asks one screenshot and no list (small-changes.test.mjs).
  write(root, 'src/b/b.scss', '.b { gap: 8px; }\n');
  const { readDelivery } = await import('../../scripts/lib/delivery.mjs');
  assert.deepEqual(readDelivery(dir).pending, [], 'Limits is its own field, not a pending decision');
  const r = run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] });
  assert.ok(r.json.items.some((i) => i.kind === 'manual test' && i.status === 'missing'), JSON.stringify(r.json.items));
  assert.ok(!r.json.items.some((i) => /pending decision/.test(i.what)));
  run('delivery/ready.mjs', { cwd: root, args: ['reviewed', 'd1'] });
  const { mergeStates } = await import('../../scripts/delivery/merge-block-states.mjs');
  mergeStates(dir);
  const after = fs.readFileSync(path.join(dir, 'plan.md'), 'utf8');
  assert.match(after, /^Limits: no Gemini key/m, 'kept when the state is rebuilt'); assert.match(after, /^Reviewed: /m);
  assert.match(after, /^## Manual test/m);
});
