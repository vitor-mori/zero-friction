// Findings from real sessions on 2026-12-30 (0.44.0 to 0.46.0) in a monorepo that keeps one commit per branch with
// several delivery plans in it: a small fix was charged with other deliveries' items, a spec was asked for a History
// row although nothing in its subject changed, the remote cache was turned off by hand in almost every command, and
// a type check that skipped the templates was taken for one that checks them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, DATA } from './helpers.mjs';

process.env.CLAUDE_PLUGIN_DATA = DATA;
const { recordWrite, recordSessionStart, sinceStart } = await import('../../scripts/lib/session-work.mjs');
const { writeState } = await import('../../scripts/lib/hookio.mjs');
const { engagement, ownWork } = await import('../../hooks/exit-gate/notes/ready.mjs');
const { deliveryGlobs } = await import('../../scripts/delivery/ready.mjs');

const sid = (n) => `own-${n}-${process.pid}-${Date.now()}`;
const PLAN = (id, files) => `# ${id}\n\nSpecs: none\n\n## Blocks\n\n### main\n- [x] a (check: x)\nFiles: ${files}\n\n## State (updated at every stop)\n\nSummary: s\nPending decisions: none\nNext step: n\n`;

// A branch whose one commit carries two deliveries' plans and their files, none with a test, and a session that
// starts on that commit.
function branchWithTwoDeliveries() {
  const root = repo({ commands: { affectedChecks: [], fullCheck: [] }, files: { unitFolders: false } });
  git(root, 'checkout', '-q', '-b', 'DEV-1006');
  const d = '.zero-friction/deliveries';
  write(root, `${d}/ai-providers/plan.md`, PLAN('ai-providers', 'libs/gravitons/**, apps/playground/**'));
  write(root, `${d}/revisao/plan.md`, PLAN('revisao', 'libs/hadrons/shell/**'));
  write(root, 'libs/gravitons/ai/provider.js', 'export const provider = () => 1;\n');
  write(root, 'apps/playground/keys/keys.js', 'export const keys = () => 1;\n');
  write(root, 'libs/hadrons/shell/frame.js', 'export const frame = () => 1;\n');
  write(root, 'libs/hadrons/baryons/field/field.js', 'export const field = () => 1;\n');
  write(root, 'libs/hadrons/baryons/field/field.test.js', 'import "./field.js";\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'feat(particles): DEV-1006');
  const session = sid('fix');
  writeState('session-start', session, { head: git(root, 'rev-parse', 'HEAD'), root, at: new Date().toISOString() });
  return { root, session };
}

test('exit gate: a fix that touches no file of the other deliveries owes none of their items, and no ready note holds the stop', () => {
  const { root, session } = branchWithTwoDeliveries();
  const file = write(root, 'libs/hadrons/baryons/field/field.js', 'export const field = () => 2;\n');
  recordWrite(session, null, [file]);
  const r = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: session, hook_event_name: 'Stop', last_assistant_message: 'Removi o subtipo.' } });
  assert.doesNotMatch(r.stdout, /Delivery (ai-providers|revisao) is not ready/, r.stdout);
  assert.doesNotMatch(r.stdout, /provider\.js|keys\.js|frame\.js/, 'no item of another delivery');
  // The fix's own new file without a test is a note of its own; the other deliveries ride along as one line.
  write(root, 'libs/hadrons/baryons/field/shown/shown.js', 'export const shown = () => 1;\n');
  recordWrite(session, null, [path.join(root, 'libs/hadrons/baryons/field/shown/shown.js')]);
  const second = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: session, hook_event_name: 'Stop', last_assistant_message: 'Pronto.' } });
  const reason = second.json?.reason || '';
  assert.match(reason, /shown\.js/, reason);
  assert.match(reason, /Open deliveries on this branch that this session's changes do not reach: ai-providers, revisao/);
  assert.doesNotMatch(reason, /Delivery (ai-providers|revisao) is not ready|provider\.js|frame\.js/);
});

test('exit gate: a fix in one delivery\'s file owes that delivery\'s items for the files it changed only', () => {
  const { root, session } = branchWithTwoDeliveries();
  write(root, 'libs/hadrons/shell/aside/aside.js', 'export const aside = () => 1;\n');
  recordWrite(session, null, [path.join(root, 'libs/hadrons/shell/aside/aside.js')]);
  const reason = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: session, hook_event_name: 'Stop', last_assistant_message: 'Pronto.' } }).json?.reason || '';
  const part = reason.slice(reason.indexOf('Delivery revisao is not ready'));
  assert.match(reason, /Delivery revisao is not ready yet \(note 1 of 3/, reason);
  assert.match(part, /no test: libs\/hadrons\/shell\/aside\/aside\.js/);
  assert.doesNotMatch(part, /frame\.js/, 'a file another session left in the delivery is not this fix\'s');
  assert.doesNotMatch(reason, /Delivery ai-providers is not ready|provider\.js|keys\.js/);
  assert.match(reason, /do not reach: ai-providers\./);
});

test('engagement: editing the plan or running run-delivery makes the delivery the session\'s; a file no plan names does not, unless it is the only one', () => {
  const { root } = branchWithTwoDeliveries();
  const d = { id: 'revisao', dir: path.join(root, '.zero-friction/deliveries/revisao') };
  assert.equal(engagement(root, d, { files: ['libs/hadrons/baryons/field/field.js'] }), null);
  assert.equal(engagement(root, d, { files: ['libs/hadrons/shell/frame.js'] }), 'files');
  assert.equal(engagement(root, d, { files: ['.zero-friction/deliveries/revisao/plan.md'] }), 'running');
  assert.equal(engagement(root, d, { files: [], tasks: [{ type: 'workflow', name: 'run-delivery', description: 'run-delivery revisao', status: 'completed' }] }), 'running');
  const lone = { id: 'x', dir: path.join(root, '.zero-friction/deliveries/x') };
  fs.mkdirSync(lone.dir, { recursive: true });
  fs.writeFileSync(path.join(lone.dir, 'plan.md'), '# x\n');
  assert.equal(engagement(root, lone, { files: ['docs/a.md'], sole: true }), 'files', 'the only delivery with no Files line takes any change');
  assert.equal(engagement(root, lone, { files: ['docs/a.md'], sole: false }), null);
});

test('records: a spec whose targets match only a shared config file owes a History row only when the change names its subject', async () => {
  const { records } = await import('../../scripts/delivery/records.mjs');
  const root = repo({ commands: { affectedChecks: [] } });
  write(root, 'docs/specs/project/dev-ports/spec.md', '---\ntargets: [nx.json, "apps/*/project.json"]\n---\n# Dev ports\n\nEach worktree shifts `{port}` by `worktree.portShift`; Storybook takes `6017`.\n\n## History\n\n| Date | Change |\n|---|---|\n');
  write(root, 'docs/specs/components/select/spec.md', '---\ntargets: ["libs/ui/select/**"]\n---\n# Select\n');
  write(root, 'nx.json', JSON.stringify({ targetDefaults: { test: { inputs: ['default'] } } }, null, 2) + '\n');
  write(root, 'apps/web/project.json', JSON.stringify({ targets: { serve: { options: { port: 4200 } } } }, null, 2) + '\n');
  write(root, 'libs/ui/select/select.js', 'export const select = 1;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base');
  const base = git(root, 'rev-parse', 'HEAD');
  const { config } = (await import('../../scripts/lib/config.mjs')).loadConfig(root);
  const specItems = () => records(root, config, { base }).items.filter((i) => i.kind === 'spec').map((i) => `${i.status} ${i.file}`);
  // A cache change in nx.json: nothing about ports.
  write(root, 'nx.json', JSON.stringify({ targetDefaults: { test: { inputs: ['default', '^production'], cache: true } } }, null, 2) + '\n');
  assert.deepEqual(specItems(), [], 'dev-ports is only mentioned by nx.json');
  // The serve port changes: the subject.
  write(root, 'apps/web/project.json', JSON.stringify({ targets: { serve: { options: { port: 4300 } } } }, null, 2) + '\n');
  assert.deepEqual(specItems(), ['missing docs/specs/project/dev-ports/spec.md']);
  assert.match(records(root, config, { base }).items.find((i) => i.kind === 'spec').why, /1 file\(s\) it covers changed \(apps\/web\/project\.json\)/);
  // A subject's own file always counts, whatever the lines say.
  git(root, 'checkout', '-q', '--', 'apps/web/project.json', 'nx.json');
  write(root, 'libs/ui/select/select.js', 'export const select = 2;\n');
  assert.deepEqual(specItems(), ['missing docs/specs/components/select/spec.md']);
});

test('cache flags: commands that turn the Nx cache off are counted; the third one gets one line, naming the skill that asks for it', async () => {
  const { flagsIn, flagSources } = await import('../../scripts/checks/cache-flags.mjs');
  assert.deepEqual(flagsIn('NX_NO_CLOUD=true pnpm exec nx run gluons:test'), ['NX_NO_CLOUD=true']);
  assert.deepEqual(flagsIn('pnpm exec nx run-many -t build --skip-nx-cache'), ['--skip-nx-cache']);
  assert.deepEqual(flagsIn('NX_DAEMON=false NX_SKIP_NX_CACHE=true npx nx affected -t lint'), ['NX_SKIP_NX_CACHE', 'NX_DAEMON=false']);
  assert.deepEqual(flagsIn('rg "NX_NO_CLOUD=true pnpm" docs'), [], 'a search is not a command that sets it');
  assert.deepEqual(flagsIn('pnpm exec nx run gluons:test'), []);

  const root = repo({ commands: { affectedChecks: [] } });
  write(root, 'nx.json', JSON.stringify({ nxCloudId: 'abc' }) + '\n');
  write(root, '.agents/skills/working-in-nx/SKILL.md', '# Nx\n\n- A result that looks wrong: for a local cache experiment add `NX_NO_CLOUD=true`.\n- Do not set `NX_NO_CLOUD` in the pipeline steps.\n');
  assert.deepEqual(flagSources(root).map((h) => `${h.file}:${h.line} ${h.flag}`), ['.agents/skills/working-in-nx/SKILL.md:3 NX_NO_CLOUD=true'], 'a line that says not to use it is no source');
  assert.equal(run('checks/cache-flags.mjs', { cwd: root }).code, 1);

  const session = sid('cache');
  const bash = (command) => run('hooks/lint-file.mjs', { input: { cwd: root, session_id: session, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command } } });
  assert.equal(bash('NX_NO_CLOUD=true pnpm exec nx run a:test').stdout, '');
  assert.equal(bash('NX_NO_CLOUD=true pnpm exec nx run b:test').stdout, '');
  const third = bash('NX_NO_CLOUD=true pnpm exec nx run c:test');
  const note = third.json?.hookSpecificOutput?.additionalContext || '';
  assert.match(note, /3 commands in this session turned Nx's cache off by hand \(NX_NO_CLOUD=true leaves out the remote cache/);
  assert.match(note, /Drop the flag unless there is a reason/);
  assert.match(note, /\.agents\/skills\/working-in-nx\/SKILL\.md:3/);
  assert.equal(bash('NX_NO_CLOUD=true pnpm exec nx run d:test').stdout, '', 'once per session');

  // Without Nx Cloud there is no remote cache to miss: no note for NX_NO_CLOUD.
  const local = repo({ commands: { affectedChecks: [] } });
  write(local, 'nx.json', '{}\n');
  const s2 = sid('local');
  for (let i = 0; i < 4; i++) assert.equal(run('hooks/lint-file.mjs', { input: { cwd: local, session_id: s2, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'NX_NO_CLOUD=true npx nx test' } } }).stdout, '');
  assert.deepEqual(flagSources(local), []);
});

test('angular type check: tsc and an inferred typecheck miss templates; ngc on the build tsconfig reaches them; a solution tsconfig or strictTemplates false does not', async () => {
  const { templateChecks, classify } = await import('../../scripts/checks/angular-typecheck.mjs');
  const root = repo({ commands: { affectedChecks: ['pnpm exec nx affected -t lint typecheck'] } });
  write(root, 'nx.json', JSON.stringify({ plugins: [{ plugin: '@nx/js/typescript', options: { typecheck: { targetName: 'typecheck' } } }] }) + '\n');
  write(root, 'libs/ui/project.json', JSON.stringify({ name: 'ui', targets: { build: { executor: '@nx/angular:package', options: { tsConfig: 'libs/ui/tsconfig.lib.json' } } } }) + '\n');
  write(root, 'libs/ui/tsconfig.json', JSON.stringify({ files: [], references: [{ path: './tsconfig.lib.json' }] }) + '\n');
  write(root, 'libs/ui/tsconfig.lib.json', JSON.stringify({ extends: './tsconfig.json', include: ['**/*.ts'], angularCompilerOptions: { strictTemplates: true } }) + '\n');
  write(root, 'libs/ui/tsconfig.spec.json', JSON.stringify({ include: ['**/*.spec.ts'] }) + '\n');
  write(root, 'libs/form/project.json', JSON.stringify({ name: 'form', targets: { build: { executor: '@nx/angular:package', options: { tsConfig: 'libs/form/tsconfig.lib.json' } }, typecheck: { executor: 'nx:run-commands', options: { command: 'ngc -p libs/form/tsconfig.lib.json --noEmit' } } } }) + '\n');
  write(root, 'libs/form/tsconfig.lib.json', JSON.stringify({ include: ['**/*.ts'] }) + '\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'ws');
  const items = templateChecks(root, { commands: { affectedChecks: ['pnpm exec nx affected -t lint typecheck'] } });
  const by = (p, w) => items.find((i) => i.project === p && i.where === w);
  assert.equal(by('ui', 'typecheck target').templates, false, 'the inferred tsc typecheck');
  assert.match(by('ui', 'typecheck target').fix, /ngc -p libs\/ui\/tsconfig\.lib\.json --noEmit/);
  assert.equal(by('form', 'typecheck target').templates, true);
  assert.equal(by('(affectedChecks)', 'affectedChecks').templates, false);
  assert.match(by('(affectedChecks)', 'affectedChecks').why, /misses templates in ui/);
  assert.equal(run('checks/angular-typecheck.mjs', { cwd: root }).code, 1);
  const ui = { root: 'libs/ui' };
  assert.equal(classify(root, 'ngc -p tsconfig.json --noEmit', ui).templates, false, 'a solution tsconfig holds no files');
  assert.equal(classify(root, 'ngc -p tsconfig.spec.json --noEmit', ui).templates, false);
  assert.equal(classify(root, 'npx tsc --noEmit -p libs/ui/tsconfig.lib.json', ui).templates, false);
  assert.equal(classify(root, 'pnpm exec nx run ui:build', ui).templates, true);
  write(root, 'libs/ui/tsconfig.lib.json', JSON.stringify({ extends: './tsconfig.json', include: ['**/*.ts'], angularCompilerOptions: { strictTemplates: false } }) + '\n');
  assert.match(classify(root, 'ngc -p tsconfig.lib.json --noEmit', ui).why, /strictTemplates: false/);
});

test('engagement: among several open deliveries, a file no Files line names goes to the only one without Files lines; with two such, to none', () => {
  const { root } = branchWithTwoDeliveries();
  const dir = (id) => path.join(root, '.zero-friction/deliveries', id);
  const loose = (id) => { fs.mkdirSync(dir(id), { recursive: true }); fs.writeFileSync(path.join(dir(id), 'plan.md'), `# ${id}\n`); return { id, dir: dir(id) }; };
  const a = loose('loose-a');
  const others = [deliveryGlobs(dir('ai-providers')), deliveryGlobs(dir('revisao'))];
  const files = ['libs/hadrons/baryons/field/field.js'];
  assert.equal(engagement(root, a, { files, others }), 'files', 'the field fix is named by no plan');
  assert.equal(engagement(root, a, { files: ['libs/hadrons/shell/frame.js'], others }), null, 'revisao names it');
  const b = loose('loose-b');
  assert.equal(engagement(root, a, { files, others: [...others, deliveryGlobs(b.dir)] }), null, 'two deliveries without Files lines: neither');
  assert.equal(engagement(root, b, { files, others: [...others, deliveryGlobs(a.dir)] }), null);
  // A run-delivery workflow names the delivery as a whole word only.
  const revisao = { id: 'revisao', dir: dir('revisao') };
  assert.equal(engagement(root, revisao, { files: [], tasks: [{ type: 'workflow', name: 'run-delivery', description: 'run-delivery revisao-2' }] }), null);
  assert.equal(engagement(root, revisao, { files: [], tasks: [{ type: 'workflow', name: 'run-delivery', description: 'run-delivery revisao' }] }), 'running');
});

test('session start: what was already changed or untracked at the start and has not changed since is not the session\'s; shell work counts as own work', () => {
  const root = repo({ commands: { affectedChecks: [] } });
  write(root, 'docs/left.md', '# left by another session\n');
  write(root, 'README.md', 'dirty before\n');
  const session = sid('start');
  const rec = recordSessionStart(root, session);
  assert.ok(rec.tree && 'docs/left.md' in rec.dirty && 'README.md' in rec.dirty, JSON.stringify(rec));
  assert.equal(ownWork({ session_id: session }, root), false, 'nothing changed since the start');
  assert.deepEqual(sinceStart(root, session, ['docs/left.md', 'README.md', 'src/new.js']), ['src/new.js']);
  // A shell command (a generator, a codemod) writes a file: no edit-tool record, but the tree changed.
  write(root, 'src/gen/gen.js', 'export const gen = 1;\n');
  assert.equal(ownWork({ session_id: session }, root), true);
  // Editing a file that was dirty at the start makes it the session's.
  const t = new Date(Date.now() + 5000);
  fs.utimesSync(write(root, 'README.md', 'dirty and edited\n'), t, t);
  assert.deepEqual(sinceStart(root, session, ['docs/left.md', 'README.md']), ['README.md']);
});

test('records: two specs\' targets make only a config file shared, and not inside the spec\'s own subject folder', async () => {
  const { isShared } = await import('../../scripts/delivery/records/spec-history.mjs');
  const g = { specsOf: new Map([
    ['libs/ui/select/select.ts', ['docs/specs/components/select/spec.md', 'docs/specs/components/form/spec.md']],
    ['libs/ui/theme.yaml', ['docs/specs/components/select/spec.md', 'docs/specs/components/form/spec.md']],
    ['libs/ui/select/select.json', ['docs/specs/components/select/spec.md', 'docs/specs/components/form/spec.md']],
  ]) };
  assert.equal(isShared(g, 'libs/ui/select/select.ts', 'docs/specs/components/form/spec.md'), false, 'a source file is never shared by the targets rule');
  assert.equal(isShared(g, 'libs/ui/theme.yaml', 'docs/specs/components/select/spec.md'), true);
  assert.equal(isShared(g, 'libs/ui/select/select.json', 'docs/specs/components/select/spec.md'), false, 'inside the select subject folder');
  assert.equal(isShared(g, 'libs/ui/select/select.json', 'docs/specs/components/form/spec.md'), true);
  assert.equal(isShared({}, 'nx.json', 'docs/specs/project/dev-ports/spec.md'), true);
});

test('jsonc: comments and trailing commas outside strings are dropped; strings keep theirs', async () => {
  const { parseJsonc } = await import('../../scripts/lib/jsonc.mjs');
  const text = '{\n  /* block\n  comment */ "a": "x // not a comment, /* nor this */",\n  // line\n  "b": [1, 2, /* c */ ],\n  "c": { "d": "e,}", },\n}\n';
  assert.deepEqual(parseJsonc(text), { a: 'x // not a comment, /* nor this */', b: [1, 2], c: { d: 'e,}' } });
  assert.deepEqual(parseJsonc('{ "p": "a\\"b, ]" }'), { p: 'a"b, ]' });
});

test('cache flags: only a part of the command that runs nx counts, never a flag in quoted text; the workspace is read once per session', async () => {
  const { flagsIn, nxRoot } = await import('../../scripts/checks/cache-flags.mjs');
  assert.deepEqual(flagsIn('grep "NX_NO_CLOUD=true" .claude/skills/nx/SKILL.md'), []);
  assert.deepEqual(flagsIn('rtk pnpm exec nx run-many -t lint --skip-nx-cache'), ['--skip-nx-cache']);
  assert.deepEqual(flagsIn('NX_NO_CLOUD=true pnpm nx affected -t test'), ['NX_NO_CLOUD=true']);
  assert.deepEqual(flagsIn('echo NX_NO_CLOUD=true && ls'), [], 'no part runs nx');
  assert.deepEqual(flagsIn('grep -r --skip-nx-cache docs | pnpm nx test a'), [], 'the flag is in the grep part');
  assert.deepEqual(flagsIn('pnpm install --skip-nx-cache'), []);
  assert.deepEqual(flagsIn('nx test a --skip-nx-cache-x'), []);
  assert.deepEqual(flagsIn('npm run verify --skip-nx-cache'), ['--skip-nx-cache'], 'a package script');
  assert.deepEqual(flagsIn('export NX_NO_CLOUD=true; nx test a'), ['NX_NO_CLOUD=true']);

  const local = repo({ commands: { affectedChecks: [] } });
  write(local, 'nx.json', '{}\n');
  const sub = path.join(local, 'libs/a');
  fs.mkdirSync(sub, { recursive: true });
  assert.equal(nxRoot(sub), local);
  const s = sid('cloud-once');
  const bash = () => run('hooks/lint-file.mjs', { cwd: sub, input: { cwd: sub, session_id: s, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'NX_NO_CLOUD=true npx nx test' } } });
  for (let i = 0; i < 3; i++) assert.equal(bash().stdout, '');
  // Connected only now: the session already read the workspace as not connected.
  write(local, 'nx.json', JSON.stringify({ nxCloudId: 'abc' }) + '\n');
  assert.equal(bash().stdout, '', 'read once per session');
});

test('angular type check: block comments and trailing commas in a tsconfig, the -p of ngc itself, and :build-storybook is no build', async () => {
  const { classify } = await import('../../scripts/checks/angular-typecheck.mjs');
  const root = repo({ commands: { affectedChecks: [] } });
  write(root, 'libs/ui/tsconfig.lib.json', '{\n  /* the build */\n  "include": ["**/*.ts",],\n  "angularCompilerOptions": { "strictTemplates": false, },\n}\n');
  write(root, 'libs/ui/tsconfig.json', '{ "files": [], "references": [{ "path": "./tsconfig.lib.json" }] }\n');
  const ui = { root: 'libs/ui' };
  assert.match(classify(root, 'ngc -p tsconfig.lib.json --noEmit', ui).why, /strictTemplates: false/, 'the JSONC tsconfig is read');
  assert.match(classify(root, 'tsc -p tsconfig.lib.json --noEmit && ngc -p tsconfig.json --noEmit', ui).why, /solution tsconfig/, 'the -p after ngc');
  assert.equal(classify(root, 'pnpm exec nx run ui:build-storybook', ui).templates, null);
  assert.equal(classify(root, 'pnpm exec nx run ui:build', ui).templates, true);
});
