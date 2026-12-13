import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp } from './helpers.mjs';
import { normalizeConfig, configFor, evidenceKept, tokensFileOf } from '../scripts/lib/config.mjs';
import { matches } from '../scripts/lib/glob.mjs';
import { mergeProjects } from '../scripts/setup/nx-projects.mjs';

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
