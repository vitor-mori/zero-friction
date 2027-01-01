import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp } from './helpers.mjs';

// A repo with a bare origin and a work branch, whose full check fails while src/bad.txt exists.
function withFullCheck() {
  const root = repo({ commands: { fullCheck: [{ name: 'restricted-lint', run: 'node -e "process.exit(require(\'fs\').existsSync(\'src/bad.txt\') ? 1 : 0)"' }] } });
  const bare = tmp('zf-origin-');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'DEV-3');
  return { root, bare };
}

test('full-check stamps a clean tree that passes, and push.mjs asks for that stamp', () => {
  const { root } = withFullCheck();
  write(root, 'src/bad.txt', 'x\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'bad');
  const refused = run('delivery/push.mjs', { args: ['--json'], cwd: root });
  assert.equal(refused.code, 1);
  assert.match(refused.json.problems.join(' '), /full check \(commands\.fullCheck\) has not passed on this tree/);
  const failing = run('checks/full-check.mjs', { cwd: root });
  assert.equal(failing.code, 1); assert.match(failing.stdout, /FAIL restricted-lint/);
  git(root, 'rm', '-q', 'src/bad.txt'); write(root, 'src/ok.txt', 'ok\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'fix');
  const passed = run('checks/full-check.mjs', { cwd: root });
  assert.equal(passed.code, 0, passed.stdout); assert.match(passed.stdout, /recorded for this tree/);
  assert.equal(run('checks/full-check.mjs', { args: ['status'], cwd: root }).code, 0);
  assert.equal(run('delivery/push.mjs', { args: ['--json'], cwd: root }).code, 0);
  write(root, 'src/more.txt', 'x\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'more');
  assert.equal(run('delivery/push.mjs', { args: ['--json'], cwd: root }).code, 1, 'a new tree needs a new pass');
  assert.equal(run('delivery/push.mjs', { args: ['--json', '--skip-full-check'], cwd: root }).code, 0, 'a work-in-progress push the person asked for');
});

test('on-base runs a command on the branch\'s base in a temporary worktree', () => {
  const { root } = withFullCheck();
  const cmd = 'node -e "process.exit(require(\'fs\').existsSync(\'src/bad.txt\') ? 1 : 0)"';
  write(root, 'src/bad.txt', 'x\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'bad');
  const r = run('checks/on-base.mjs', { args: [cmd, '--base', 'main', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr); assert.equal(r.json.ok, true, 'it passes on main: the branch caused it');
  assert.equal(git(root, 'worktree', 'list').split('\n').length, 1, 'the temporary worktree is gone');
  git(root, 'checkout', '-q', 'main'); write(root, 'src/bad.txt', 'x\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'bad on main');
  git(root, 'checkout', '-q', 'DEV-3');
  assert.equal(run('checks/on-base.mjs', { args: [cmd, '--base', 'main'], cwd: root }).code, 1, 'fails on the base too');
});

test('a gate a decision record sets holds the push until the step is recorded as done', () => {
  const root = repo({ gates: [{ name: 'model-eval', paths: ['libs/ai/guide/**'], step: 'run the model evaluation before changing what the model reads', decision: 'docs/adr/0038-eval.md' }] });
  const bare = tmp('zf-origin-'); git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare); git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'DEV-4');
  write(root, 'libs/ai/other.ts', 'x\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'other');
  assert.equal(run('checks/gates.mjs', { args: ['check'], cwd: root }).code, 0, 'no gate reached');
  write(root, 'libs/ai/guide/form.md', 'new text\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'guide');
  const check = run('checks/gates.mjs', { args: ['check', '--json'], cwd: root });
  assert.equal(check.code, 1); assert.deepEqual(check.json.map((g) => [g.name, g.files]), [['model-eval', ['libs/ai/guide/form.md']]]);
  const refused = run('delivery/push.mjs', { args: ['--json'], cwd: root });
  assert.equal(refused.code, 1); assert.match(refused.json.problems.join(' '), /gate model-eval \(docs\/adr\/0038-eval\.md\)/);
  assert.equal(run('checks/gates.mjs', { args: ['done', 'model-eval'], cwd: root }).code, 2, '--by is required');
  assert.equal(run('checks/gates.mjs', { args: ['done', 'model-eval', '--by', 'Vitor'], cwd: root }).code, 0);
  assert.equal(run('delivery/push.mjs', { args: ['--json'], cwd: root }).code, 0);
  const forFile = run('config/config.mjs', { args: ['for', 'libs/ai/guide/form.md', '--json'], cwd: root });
  assert.equal(forFile.json?.gates?.[0]?.name, 'model-eval', forFile.stdout);
});

// ---- reinvented components ----
function library() {
  const root = repo({ commands: { affectedChecks: [] }, files: { unitFolders: false, unitTests: false } });
  for (const n of ['chip', 'options-list', 'button', 'select', 'icon']) write(root, `libs/ui/${n}/${n}.component.ts`, `@Component({ selector: 'ui-${n}', template: '' })\nexport class X {}\n`);
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'library');
  git(root, 'checkout', '-q', '-b', 'chat');
  return root;
}

test('reinvented.mjs names a class drawn like a library component in a file that does not use it', async () => {
  const { reinvented, namesComponent, libraryComponents } = await import('../../scripts/checks/reinvented.mjs');
  const root = library();
  assert.equal(libraryComponents(root, {}).length, 5);
  assert.deepEqual(libraryComponents(root, { designSystem: { componentPrefixes: ['zz'] } }), []);
  write(root, 'apps/chat/tools/tools.component.html', '<div class="toolbar">\n  <span class="model-chip">GPT</span>\n</div>\n');
  write(root, 'apps/chat/tools/tools.component.scss', '.model-chip { padding: 4px; }\n');
  write(root, 'apps/chat/files/files.component.html', '<ui-chip class="file-chip">a.pdf</ui-chip>\n');
  write(root, 'libs/ui/chip/chip.component.scss', '.chip { padding: 4px; }\n');
  const r = reinvented(root, {});
  assert.deepEqual(r.items.map((i) => `${i.file}:${i.component}`), ['apps/chat/tools/tools.component.html:ui-chip', 'apps/chat/tools/tools.component.scss:ui-chip'], 'not the file that uses ui-chip, not the component\'s own folder');
  assert.ok(namesComponent('chips', { word: 'chip', prefix: 'ui' }));
  assert.ok(!namesComponent('chipper', { word: 'chip', prefix: 'ui' }));
  assert.ok(!namesComponent('ui-chip__label', { word: 'chip', prefix: 'ui' }));
  const cli = run('checks/reinvented.mjs', { cwd: root });
  assert.equal(cli.code, 1); assert.match(cli.stdout, /class "model-chip" looks like <ui-chip>/);
  const gate = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: `re-${Date.now()}`, hook_event_name: 'Stop' } });
  assert.match(gate.json?.reason || '', /hand-made copy of a component[\s\S]*model-chip/);
});

test('reinvented.mjs leaves utility classes, an app\'s own prefix, compound components and script code alone', async () => {
  const { reinvented } = await import('../../scripts/checks/reinvented.mjs');
  const root = library();
  for (const n of ['card', 'page', 'nav', 'menu', 'shell']) write(root, `apps/web/${n}/${n}.component.ts`, `@Component({ selector: 'app-${n}', template: '' })\nexport class X {}\n`);
  write(root, 'libs/ui/chip-list/chip-list.component.ts', "@Component({ selector: 'ui-chip-list', template: '' })\nexport class X {}\n");
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'more');
  write(root, 'apps/web/home/home.component.html', '<div class="items-center text-sm card-header page-header material-icons select-none options-list-wrapper"></div>\n');
  write(root, 'libs/ui/chip-list/chip-list.component.scss', '.chip-list { gap: 4px; }\n');
  write(root, 'apps/web/store/store.ts', '  .select((state) => state.options.filter((o) => {\n');
  assert.deepEqual(reinvented(root, {}).items, []);
});

test('a committed tree the full check never passed on is named before the work is called done, and ready.mjs counts it', () => {
  const root = repo({ commands: { affectedChecks: [], fullCheck: [{ name: 'all', run: 'node -e "0"' }] }, files: { unitFolders: false, unitTests: false } });
  git(root, 'checkout', '-q', '-b', 'work');
  write(root, '.gitignore', '.zero-friction/deliveries/\n');
  write(root, 'src/a.js', 'export const a = 1;\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'a');
  const input = { cwd: root, session_id: `fc-${Date.now()}`, hook_event_name: 'Stop' };
  const a = run('hooks/exit-gate.mjs', { input });
  assert.match(a.json?.reason || '', /full check \(commands\.fullCheck\) has not passed on this tree/);
  write(root, 'src/b.js', 'export const b = 1;\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'b');
  write(root, 'scratch.txt', 'notes');
  assert.equal(run('hooks/exit-gate.mjs', { input }).stdout, '', 'once per branch and session, not again for the next commit');
  const other = run('hooks/exit-gate.mjs', { input: { ...input, session_id: `fc-other-${Date.now()}` } });
  assert.match(other.json?.reason || '', /full check/, 'an untracked scratch file does not hide it');
  assert.match(other.json?.reason || '', /untracked files scratch\.txt are not in the commit: stage \(git add\), ignore or remove them/, 'and the note names it, as full-check.mjs counts it');
  write(root, 'src/a.js', 'export const a = 2;\n');
  assert.equal(run('hooks/exit-gate.mjs', { input: { ...input, session_id: `fc-tracked-${Date.now()}` } }).json?.reason?.includes('full check (commands.fullCheck) has not passed') ?? false, false, 'a tracked change is work under way: no note');
  git(root, 'checkout', '-q', '--', 'src/a.js');
  fs.rmSync(path.join(root, 'scratch.txt'));
  write(root, '.zero-friction/deliveries/d1/plan.md', '# d1 D\n\nSpecs: x\nReason: r\n\n## State\n\nReviewed: 2999-01-01T00:00:00Z by me\n');
  let r = run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] });
  assert.ok(r.json.items.some((i) => i.kind === 'full check' && i.status === 'missing'), JSON.stringify(r.json.items));
  assert.equal(run('checks/full-check.mjs', { cwd: root }).code, 0);
  r = run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] });
  assert.ok(!r.json.items.some((i) => i.kind === 'full check'));
  assert.equal(run('hooks/exit-gate.mjs', { input: { ...input, session_id: `fc2-${Date.now()}` } }).stdout, '', 'stamped: no note');
});

test('component-home.mjs says whether a component is the workspace\'s, the organization\'s or outside', async () => {
  const { componentHome } = await import('../../scripts/checks/component-home.mjs');
  const root = repo({ commands: { affectedChecks: [] } });
  write(root, 'libs/ui/package.json', JSON.stringify({ name: '@acme/ui' }));
  write(root, 'libs/ui/chip/chip.component.ts', "@Component({ selector: 'ui-chip', template: '' })\nexport class X {}\n");
  write(root, 'node_modules/forms-kit/package.json', JSON.stringify({ name: 'forms-kit', repository: { url: 'git+ssh://git@bitbucket.org/acme/forms-kit.git' } }));
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'ui');
  const cfg = { reuse: { orgScopes: ['@acme', 'bitbucket.org/acme'], requestSkill: 'filing-jira-issues' } };
  assert.equal(componentHome(root, cfg, '@acme/ui').home, 'workspace');
  assert.equal(componentHome(root, cfg, 'ui-chip').home, 'workspace');
  const org = componentHome(root, cfg, 'forms-kit');
  assert.equal(org.home, 'organization'); assert.match(org.next, /filing-jira-issues/);
  assert.equal(componentHome(root, cfg, '@acme/charts').home, 'organization');
  assert.equal(componentHome(root, cfg, '@angular/material').home, 'external');
  assert.equal(componentHome(root, {}, '@angular/material').home, 'unknown');
  // A tag an installed organization package declares (an app using the library's ui-badge).
  write(root, 'package.json', JSON.stringify({ name: 'app', dependencies: { '@acme/acme-design': '1', 'forms-kit': '1' } }));
  write(root, 'node_modules/@acme/acme-design/package.json', JSON.stringify({ name: '@acme/acme-design' }));
  write(root, 'node_modules/@acme/acme-design/fesm2022/badge.mjs', "selectors: [['ui-badge']], customElements.define('ui-badge', X)\n");
  const tag = componentHome(root, cfg, 'ui-badge');
  assert.equal(tag.home, 'organization'); assert.equal(tag.package, '@acme/acme-design'); assert.match(tag.next, /only on the person's yes/);
  assert.equal(componentHome(root, cfg, 'zz-unknown').home, 'unknown');
  const { matchesOrg } = await import('../../scripts/checks/component-home.mjs');
  assert.equal(matchesOrg('@acmecorp/x', ['@acme']), false);
  assert.equal(matchesOrg('git+https://bitbucket.org/acmex/a.git', ['bitbucket.org/acme']), false);
  assert.equal(matchesOrg('git@bitbucket.org:acme/acme-guidelines.git', ['bitbucket.org/acme']), true);
  assert.equal(matchesOrg('git+ssh://git@bitbucket.org/acme/x.git', ['bitbucket.org/acme']), true);
  assert.equal(matchesOrg('https://github.com/acme/x', ['github.com/acme']), true);
});

test('new-units.mjs names a second story file beside a component and a style file no component owns', async () => {
  const { newUnits } = await import('../../scripts/checks/new-units.mjs');
  const root = repo({ commands: { affectedChecks: [] }, files: { unitTests: false } });
  write(root, 'libs/ui/nav/nav.component.ts', 'export class Nav {}\n');
  write(root, 'libs/ui/nav/nav.component.scss', '.nav {}\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'nav'); git(root, 'checkout', '-q', '-b', 'w');
  write(root, 'libs/ui/nav/nav.stories.ts', 'export default {};\n');
  write(root, 'libs/ui/nav/nav-states.stories.ts', 'export default {};\n');
  write(root, 'libs/ui/nav/stories/composition/nav-shell.stories.ts', 'export default {};\n');
  write(root, 'libs/ui/shared/_chips.scss', '.chip {}\n');
  write(root, 'libs/prism/mixins/_surface.scss', '@mixin surface {}\n');
  write(root, 'libs/ui/card/card.component.scss', '.card {}\n'); write(root, 'libs/ui/card/card.component.ts', 'export class Card {}\n');
  const r = newUnits(root, { files: { unitTests: false }, designSystem: { stylesHome: 'libs/prism' } });
  const kinds = r.items.map((i) => `${i.kind}: ${i.file}`);
  assert.ok(kinds.some((k) => /^stories: libs\/ui\/nav\/nav(-states)?\.stories\.ts$/.test(k)), kinds.join('\n'));
  assert.ok(kinds.includes('shared style: libs/ui/shared/_chips.scss'), kinds.join('\n'));
  assert.ok(!kinds.some((k) => /prism|card\.component\.scss|stories\/composition/.test(k)), kinds.join('\n'));
  assert.match(r.items.find((i) => i.kind === 'shared style').why, /libs\/prism as a mixin or class/);
});

test('reinvented.mjs lists a component the change adds, with the ones to compare it against', async () => {
  const { newComponents } = await import('../../scripts/checks/reinvented.mjs');
  const root = library();
  write(root, 'libs/ui/observation/observation.component.ts', "@Component({ selector: 'ui-observation', template: '' })\nexport class O {}\n");
  const r = newComponents(root, {});
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].component, 'ui-observation');
  assert.ok(r.items[0].compare.includes('ui-chip') && !r.items[0].compare.includes('ui-observation'));
  const gate = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: `nc-${Date.now()}`, hook_event_name: 'Stop' } });
  assert.match(gate.json?.reason || '', /adds a component[\s\S]*ui-observation[\s\S]*ui-chip/);
});

test('new-units.mjs leaves a flat folder of components, folder components, global styles and moved files alone', async () => {
  const { newUnits } = await import('../../scripts/checks/new-units.mjs');
  const { newComponents } = await import('../../scripts/checks/reinvented.mjs');
  const root = library();
  write(root, 'libs/react/src/lib/Button.tsx', 'export const Button = () => null;\n'); write(root, 'libs/react/src/lib/Button.stories.tsx', 'export default {};\n');
  write(root, 'libs/ui/old/observation.component.ts', "@Component({ selector: 'ui-observation', template: '' })\nexport class O {}\n");
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'more');
  write(root, 'libs/react/src/lib/Input.tsx', 'export const Input = () => null;\n'); write(root, 'libs/react/src/lib/Input.stories.tsx', 'export default {};\n');
  write(root, 'src/components/Card/index.tsx', 'export default () => null;\n'); write(root, 'src/components/Card/styles.module.css', '.a {}\n');
  write(root, 'apps/admin/src/styles.scss', 'body {}\n'); write(root, 'apps/admin/src/main.ts', 'boot();\n');
  write(root, 'libs/ui/shared/_tokens-ish.scss', '.x {}\n');
  fs.mkdirSync(path.join(root, 'libs/ui/observation'));
  fs.renameSync(path.join(root, 'libs/ui/old/observation.component.ts'), path.join(root, 'libs/ui/observation/observation.component.ts'));
  const items = newUnits(root, { files: { unitTests: false, unitFolders: false }, designSystem: { stylesHome: './libs/prism' } }).items.map((i) => `${i.kind}: ${i.file}`);
  assert.deepEqual(items, ['shared style: libs/ui/shared/_tokens-ish.scss']);
  assert.deepEqual(newComponents(root, {}, { base: 'HEAD' }).items, [], 'a moved component is not new');
  const app = repo({ commands: { affectedChecks: [] } });
  write(app, 'src/app/settings/settings.component.ts', "@Component({ selector: 'app-settings' })\nexport class S {}\n");
  assert.deepEqual(newComponents(app, {}).items, [], 'no library to compare against');
});

test('new-units.mjs flags another component look beside a component and a library styles folder, not a workshop folder or a docs page', async () => {
  const { newUnits } = await import('../../scripts/checks/new-units.mjs');
  const root = repo({ commands: { affectedChecks: [] }, files: { unitTests: false } });
  write(root, 'libs/ui/expansion/expansion.component.ts', 'export class Expansion {}\n');
  write(root, 'libs/ui/expansion/index.ts', "export * from './expansion.component';\n");
  write(root, 'apps/storybook/src/Card.stories.ts', 'export default {};\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base'); git(root, 'checkout', '-q', '-b', 'w');
  write(root, 'libs/ui/expansion/_card-frame.scss', '.frame {}\n');
  write(root, 'libs/ui/expansion/expansion.scss', '.e {}\n');
  write(root, 'libs/ui/src/lib/styles/_shared.scss', '.s {}\n');
  write(root, 'libs/ui/src/styles/_foundation.scss', '.f {}\n');
  write(root, 'apps/storybook/src/Button.stories.ts', 'export default {};\n');
  write(root, 'libs/ui/expansion/expansion.stories.ts', 'export default {};\n');
  write(root, 'libs/ui/expansion/expansion.stories.mdx', '# Expansion\n');
  const kinds = newUnits(root, { files: { unitTests: false, unitFolders: false } }).items.map((i) => `${i.kind}: ${i.file}`).sort();
  assert.deepEqual(kinds, ['shared style: libs/ui/expansion/_card-frame.scss', 'shared style: libs/ui/src/lib/styles/_shared.scss']);
});
