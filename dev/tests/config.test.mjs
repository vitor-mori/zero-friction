import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp, PLUGIN } from './helpers.mjs';
import { normalizeConfig, configFor, evidenceKept, tokensFileOf } from '../../scripts/lib/config.mjs';
import { matches } from '../../scripts/lib/glob.mjs';
import { mergeProjects } from '../../scripts/setup/nx-projects.mjs';

test('older configs normalize: projectType → projects, fullCheck string → list, designSystem.source → sources', () => {
  const c = normalizeConfig({ projectType: 'library', commands: { fullCheck: 'npm test' }, designSystem: { source: 'figma', tokensFile: 'tokens.json' } });
  assert.deepEqual(c.projects, [{ name: 'root', path: '.', type: 'library' }]);
  assert.deepEqual(c.commands.fullCheck, [{ name: 'full', run: 'npm test' }]);
  assert.deepEqual(c.designSystem.sources, [{ kind: 'figma', role: 'design-reference', file: 'tokens.json' }]);
  assert.equal(tokensFileOf(c), 'tokens.json');
  assert.deepEqual(normalizeConfig({ commands: { fullCheck: '' } }).commands.fullCheck, []);
});

const CFG = {
  stackSkills: { '**/*.ts': ['writing-ts'] },
  commands: { lintFile: { '**/*.ts': 'eslint {file}' }, affectedChecks: ['tsc'], fullCheck: [{ name: 'all', run: 'nx run-many -t lint test build' }] },
  sizing: { small: 'global small', large: 'global large' },
  projects: [
    { name: 'root', path: '.', type: 'app' },
    { name: 'api', path: 'apps/api', type: 'app', stackSkills: ['working-in-spring-boot'], commands: { lintFile: { 'src/**/*.java': 'spotless {file}' }, affectedChecks: ['gradle check'] }, sizing: { small: 'api small' } },
    { name: 'ui', path: 'libs/ui', type: 'library', stackSkills: { 'src/**/*.ts': ['writing-lit-components'] } },
  ],
};

test('configFor picks the longest project path and applies its skills, commands and sizing', () => {
  const c = normalizeConfig(CFG);
  const api = configFor(c, 'apps/api/src/A.java', matches);
  assert.equal(api.project.name, 'api');
  assert.deepEqual(api.stackSkills, ['working-in-spring-boot']);
  assert.deepEqual(api.commands.lintFile, ['spotless {file}'], 'project globs are relative to the project');
  assert.deepEqual(api.commands.affectedChecks, ['gradle check']);
  assert.deepEqual(api.sizing, { small: 'api small', large: 'global large' });
  assert.deepEqual(api.commands.fullCheck, [{ name: 'all', run: 'nx run-many -t lint test build' }]);
  const ui = configFor(c, 'libs/ui/src/button.ts', matches);
  assert.equal(ui.project.type, 'library');
  assert.deepEqual(ui.stackSkills.sort(), ['writing-lit-components', 'writing-ts']);
  assert.deepEqual(ui.commands.lintFile, ['eslint {file}']);
  assert.equal(configFor(c, 'tools/x.mjs', matches).project.name, 'root');
});

test('config CLI: get resolves over the template, for describes a file, unknown key exits 1', () => {
  const root = repo({ commands: { fullCheck: 'npm test' }, projects: CFG.projects });
  assert.equal(run('config/config.mjs', { args: ['get', 'paths.decisions'], cwd: root }).stdout.trim(), 'docs/adr');
  assert.deepEqual(JSON.parse(run('config/config.mjs', { args: ['get', 'commands.fullCheck'], cwd: root }).stdout), [{ name: 'full', run: 'npm test' }]);
  const f = JSON.parse(run('config/config.mjs', { args: ['for', 'apps/api/src/A.java'], cwd: root }).stdout);
  assert.equal(f.project.name, 'api');
  assert.equal(run('config/config.mjs', { args: ['get', 'nope.x'], cwd: root }).code, 1);
  assert.equal(run('config/config.mjs', { args: ['projects'], cwd: root }).code, 0);
  assert.equal(run('config/config.mjs', { args: [], cwd: root }).code, 2);
});

test('evidence is kept only when paths.evidence is outside the deliveries folder', () => {
  const root = tmp();
  assert.equal(evidenceKept(root, { paths: {} }), false);
  assert.equal(evidenceKept(root, { paths: { evidence: '.zero-friction/deliveries/ev' } }), false);
  assert.equal(evidenceKept(root, { paths: { evidence: '.zero-friction/evidence' } }), true);
});

test('nx-projects reads Nx projects and merges them keeping each project\'s own fields', () => {
  const root = repo({ projects: [{ name: 'ui', path: 'old', type: 'library', stackSkills: ['x'] }, { name: 'gone', path: 'apps/gone', type: 'app' }] });
  const fake = write(root, 'fake-nx.mjs', `const [, , cmd, what, name] = process.argv;
if (what === 'projects') console.log(JSON.stringify(['ui', 'shop']));
else console.log(JSON.stringify(name === 'ui' ? { root: 'libs/ui', projectType: 'library' } : { root: 'apps/shop', projectType: 'application' }));`);
  const nx = `node ${JSON.stringify(fake)}`;
  const r = run('setup/nx-projects.mjs', { args: ['--nx', nx], cwd: root });
  assert.deepEqual(JSON.parse(r.stdout), [{ name: 'shop', path: 'apps/shop', type: 'app' }, { name: 'ui', path: 'libs/ui', type: 'library' }]);
  const w = run('setup/nx-projects.mjs', { args: ['--nx', nx, '--write', '--json'], cwd: root });
  assert.equal(w.code, 0, w.stderr);
  const cfg = JSON.parse(fs.readFileSync(path.join(root, '.zero-friction/config.json'), 'utf8'));
  assert.deepEqual(cfg.projects.find((p) => p.name === 'ui'), { name: 'ui', path: 'libs/ui', type: 'library', stackSkills: ['x'] });
  assert.deepEqual(w.json.removed, ['gone']);
  assert.deepEqual(mergeProjects([], [{ name: 'a', path: 'a', type: 'app' }]).added, ['a']);
});

test('orchestration: older thresholds become mode auto; tag rules and generators apply per project', () => {
  assert.deepEqual(normalizeConfig({ orchestration: { workflowMinBlocks: 3, workflowMinRequests: 2 } }).orchestration, { mode: 'auto', minIndependentBlocks: 3, maxParallel: 4, tokenBudget: 1500000 });
  const c = normalizeConfig({
    projects: [{ name: 'ui', path: 'libs/ui', tags: ['type:ui'], commands: { affectedChecks: ['own'] } }, { name: 'api', path: 'apps/api', tags: ['type:api'] }],
    tagRules: { 'type:ui': { stackSkills: ['working-in-angular'], commands: { affectedChecks: ['tag'], affectedTests: 'tag-tests' }, generators: [{ name: 'component', command: 'nx g c', creates: ['src/lib/*/*.component.ts'] }] } },
    generators: [{ name: 'global', command: 'plop x' }, { name: 'api-only', command: 'nx g endpoint', tags: ['type:api'] }],
  });
  const ui = configFor(c, 'libs/ui/src/lib/a/a.component.ts', matches);
  assert.deepEqual(ui.stackSkills, ['working-in-angular']);
  assert.deepEqual(ui.commands.affectedChecks, ['own']);
  assert.equal(ui.commands.affectedTests, 'tag-tests');
  assert.deepEqual(ui.generators.map((g) => g.name), ['global', 'component']);
  assert.equal(ui.createdBy, 'component');
  assert.deepEqual(ui.project.tags, ['type:ui']);
  assert.deepEqual(configFor(c, 'apps/api/x.ts', matches).generators.map((g) => g.name), ['global', 'api-only']);
});

test('config for finds the specs whose targets match the file; config validate reports errors and older fields', () => {
  const root = repo({ projects: [{ name: 'ui', path: 'libs/ui', type: 'library' }], orchestration: { workflowMinBlocks: 2 } });
  write(root, 'libs/ui/x.ts', '');
  write(root, 'docs/specs/components/button/spec.md', '---\ntargets:\n  - libs/ui/src/lib/button/**\n---\n# Button\n');
  write(root, 'docs/specs/components/button/glossary.md', '# Terms\n');
  write(root, 'docs/specs/components/select/spec.md', '---\ntargets: [libs/ui/src/lib/select/**, "docs/select.md"]\n---\n# Select\n');
  write(root, 'docs/specs/_retired/old/spec.md', '---\ntargets: [libs/**]\n---\n');
  const f = run('config/config.mjs', { cwd: root, args: ['for', 'libs/ui/src/lib/button/button.component.ts'] });
  assert.deepEqual(f.json.specs, [{ spec: 'docs/specs/components/button/spec.md', glossary: 'docs/specs/components/button/glossary.md' }]);
  assert.deepEqual(run('config/config.mjs', { cwd: root, args: ['for', 'docs/select.md'] }).json.specs.map((s) => s.spec), ['docs/specs/components/select/spec.md']);
  const ok = run('config/config.mjs', { cwd: root, args: ['validate', '--json'] });
  assert.equal(ok.code, 0, ok.stdout);
  assert.ok(ok.json.warnings.some((w) => /workflowMinBlocks/.test(w)));
  write(root, '.zero-friction/config.json', JSON.stringify({ orchestration: { mode: 'sometimes' }, projects: [{ path: 'nope', type: 'thing' }], comands: {}, tagRules: { 'scope:x': {} } }));
  const bad = run('config/config.mjs', { cwd: root, args: ['validate', '--json'] });
  assert.equal(bad.code, 1);
  for (const rx of [/orchestration.mode/, /projects\[0\].type/, /unknown key comands/]) assert.ok(bad.json.errors.some((e) => rx.test(e)), `${rx}\n${bad.json.errors.join('\n')}`);
  assert.ok(bad.json.warnings.some((w) => /scope:x/.test(w)) && bad.json.warnings.some((w) => /nope/.test(w)));
});

test('the template config is valid against its own schema', async () => {
  const { validate } = await import('../../scripts/lib/schema.mjs');
  const dir = path.join(PLUGIN, 'scripts', 'config', 'templates');
  const schema = JSON.parse(fs.readFileSync(path.join(dir, 'config.schema.json'), 'utf8'));
  assert.deepEqual(validate(schema, JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'))), []);
});

test('the schema checks evidence and ui budgets field by field', async () => {
  const { validate } = await import('../../scripts/lib/schema.mjs');
  const dir = path.join(PLUGIN, 'scripts', 'config', 'templates');
  const schema = JSON.parse(fs.readFileSync(path.join(dir, 'config.schema.json'), 'utf8'));
  const base = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  const errs = validate(schema, { ...base,
    evidence: { ...base.evidence, imageFormat: 'gif', video: { format: 'avi' }, cropp: 'x' },
    ui: { ...base.ui, budgets: { lighthouse: { performance: 120 }, network: { maxRequests: 0 } } } });
  const text = errs.join('\n');
  for (const want of [/imageFormat.*not one of/, /video\.format.*not one of/, /unknown key cropp/, /performance: above 100/, /maxRequests: below 1/]) assert.match(text, want);
  assert.deepEqual(validate(schema, { ...base, ui: { ...base.ui, budgets: { lighthouse: { accessibility: 95 }, network: { maxTransferKb: 500 } } } }), []);
});

test('config for gives the ADR folder: the project\'s own for a library that has one, the global one otherwise', () => {
  const c = normalizeConfig({ paths: { decisions: 'docs/adr' }, projects: [
    { name: 'kit', path: 'libs/kit', type: 'library', decisions: 'libs/kit/docs/adr' },
    { name: 'app', path: 'apps/app', type: 'app' },
  ] });
  assert.equal(configFor(c, 'libs/kit/src/a.ts', matches).decisions, 'libs/kit/docs/adr');
  assert.equal(configFor(c, 'apps/app/src/a.ts', matches).decisions, 'docs/adr');
});

test('the main checkout of a worktree is known without git; plans and evidence stay in the checkout itself; paths.deliveries is ignored with a warning', async () => {
  const { deliveriesDir, evidenceDir, mainCheckoutRoot } = await import('../../scripts/lib/config.mjs');
  const main = path.resolve('/w/app');
  const wt = path.join(main, '.claude', 'worktrees', 'blk');
  assert.equal(mainCheckoutRoot(wt), main);
  assert.equal(mainCheckoutRoot(path.join(wt, 'src')), main);
  assert.equal(mainCheckoutRoot(main), main);
  assert.equal(deliveriesDir(main), path.join(main, '.zero-friction', 'deliveries'));
  assert.equal(deliveriesDir(wt), path.join(wt, '.zero-friction', 'deliveries'), 'a worktree keeps its own plans');
  assert.equal(evidenceDir(wt, { paths: {} }, 'D1'), path.join(wt, '.zero-friction', 'deliveries', 'D1', 'evidence'));
  assert.equal(evidenceDir(wt, { paths: { evidence: 'docs/evidence' } }, 'D1'), path.join(wt, 'docs', 'evidence', 'D1'));
  assert.equal(normalizeConfig({ paths: { deliveries: 'plans' } }).paths.deliveries, '.zero-friction/deliveries');
  const root = repo({ paths: { deliveries: 'plans' } });
  const v = run('config/config.mjs', { args: ['validate', '--json'], cwd: root });
  assert.ok(v.json.warnings.some((w) => /paths\.deliveries is no longer read/.test(w)), v.stdout);
});

// A key written twice in a template wins silently (a second "reuse" once replaced the reuse scan's settings).
function duplicateKeys(text) {
  const dups = []; let i = 0;
  const ws = () => { while (/\s/.test(text[i])) i++; };
  const str = () => { let s = ''; i++; while (text[i] !== '"') { if (text[i] === '\\') { s += text[i] + text[i + 1]; i += 2; } else s += text[i++]; } i++; return s; };
  const value = (where) => {
    ws();
    if (text[i] === '{') {
      i++; const seen = new Set(); ws();
      if (text[i] === '}') { i++; return; }
      for (;;) { ws(); const k = str(); if (seen.has(k)) dups.push(`${where}.${k}`); seen.add(k); ws(); i++; value(`${where}.${k}`); ws(); if (text[i++] === '}') return; }
    }
    if (text[i] === '[') { i++; ws(); if (text[i] === ']') { i++; return; } for (;;) { value(where); ws(); if (text[i++] === ']') return; } }
    if (text[i] === '"') { str(); return; }
    while (i < text.length && !/[,\]}\s]/.test(text[i])) i++;
  };
  value('');
  return dups;
}

test('the config template and schema write each key once', () => {
  for (const f of ['config.json', 'config.schema.json']) {
    assert.deepEqual(duplicateKeys(fs.readFileSync(path.join(PLUGIN, 'scripts/config/templates', f), 'utf8')), [], f);
  }
  assert.deepEqual(duplicateKeys('{"a":1,"b":{"c":1,"c":2},"a":[{"x":1}]}'), ['.b.c', '.a']);
});

test('config set takes bracketed and JSON key paths, keeps strings the schema wants, and refuses a value that breaks it', () => {
  const root = repo({ version: 1 });
  const get = () => JSON.parse(fs.readFileSync(path.join(root, '.zero-friction/config.json'), 'utf8'));
  assert.equal(run('config/config.mjs', { args: ['set', 'commands.lintFile["**/*.{ts,js}"]', 'npx eslint {file}', '--project'], cwd: root }).code, 0);
  assert.equal(run('config/config.mjs', { args: ['set', '["commands","formatFile","**/*.md"]', 'npx prettier --write {file}', '--project'], cwd: root }).code, 0);
  assert.equal(run('config/config.mjs', { args: ['set', 'gitHost.baseBranch', '2024', '--project'], cwd: root }).code, 0);
  assert.deepEqual(get().commands, { lintFile: { '**/*.{ts,js}': 'npx eslint {file}' }, formatFile: { '**/*.md': 'npx prettier --write {file}' } });
  assert.equal(get().gitHost.baseBranch, '2024', 'a number-looking branch name stays a string');
  const bad = run('config/config.mjs', { args: ['set', 'gitHost.mode', 'sometimes', '--project'], cwd: root });
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /Not written: gitHost\.mode/);
  assert.equal(get().gitHost.mode, undefined);
  assert.equal(run('config/config.mjs', { args: ['get', 'commands.lintFile["**/*.{ts,js}"]'], cwd: root }).stdout.trim(), 'npx eslint {file}');
});

test('keys nothing reads any more (setup.rtk, the narration keys) are warnings, not schema errors', async () => {
  const { validateConfig } = await import('../../scripts/config/config.mjs');
  const r = validateConfig(repo(), { setup: { rtk: true }, evidence: { audio: { narration: true, music: 'none' } } }, { layer: 'user' });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, ['setup is no longer read; remove it', 'evidence.audio.narration is no longer read; remove it']);
});

test('the template assumes no stack\'s commands; JavaScript defaults live in their own file', () => {
  const tpl = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'scripts/config/templates/config.json'), 'utf8'));
  assert.deepEqual(tpl.commands, { formatFile: {}, lintFile: {}, affectedChecks: [], affectedTests: '', fullCheck: [], changedLines: [] });
  const js = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'scripts/config/templates/commands-js.json'), 'utf8'));
  assert.match(js.formatFile['**/*.{ts,js,mjs,scss,css,html,json,md}'], /prettier/);
  assert.equal(tpl.gitHost.stopSuperseded, true);
  assert.deepEqual(tpl.evals.pluginsOff, ['context-mode@context-mode'], 'only the companion setup installs, no one person\'s plugins');
  assert.equal(tpl.addons.codegraph.enabled, undefined, 'unset: setup installs nothing, an index already there is still used');
});

test('an older JavaScript project file that left out the command keys equal to the old template keeps them; other stacks get none', async () => {
  const { legacyCommandDefaults } = await import('../../scripts/config/js-defaults.mjs');
  const js = tmp(); write(js, 'package.json', '{}');
  const kept = legacyCommandDefaults(js, { lintFile: { '**/*.ts': 'pnpm oxlint {file}' } });
  assert.deepEqual(Object.keys(kept).sort(), ['affectedChecks', 'affectedTests', 'formatFile', 'fullCheck']);
  assert.match(kept.formatFile['**/*.{ts,js,mjs,scss,css,html,json,md}'], /npx prettier --write/);
  const go = tmp(); write(go, 'go.mod', 'module x\n');
  assert.deepEqual(legacyCommandDefaults(go, {}), {}, 'a Go project never inherits npx prettier');
});
