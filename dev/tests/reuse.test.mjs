import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git } from './helpers.mjs';
import { normalizeLine, windows, mergeHits } from '../../scripts/reuse/reuse-scan.mjs';
import { detectGenerators } from '../../scripts/reuse/list-generators.mjs';
import { expandPatterns, readGradle, readMaven, readWorkspaces } from '../../scripts/setup/workspace-projects.mjs';
import { normalizeConfig } from '../../scripts/lib/config.mjs';

const SERVICE = (n) => `import { Injectable } from '@angular/core';
@Injectable({ providedIn: 'root' })
export class ${n}Service {
  private items: ${n}[] = [];
  list(): ${n}[] {
    return this.items.slice();
  }
  get(id: string): ${n} | undefined {
    return this.items.find((x) => x.id === id);
  }
  create(item: ${n}): ${n} {
    this.items.push(item);
    return item;
  }
  remove(id: string): boolean {
    const before = this.items.length;
    this.items = this.items.filter((x) => x.id !== id);
    return this.items.length < before;
  }
}
`;

test('normalizeLine drops lines without logic and can ignore identifiers', () => {
  for (const l of ['', '  }', '});', 'import x from "y";', '// note', ' * doc', '@Override']) assert.equal(normalizeLine(l), '', l);
  assert.equal(normalizeLine('  return   this.items;  // keep'), 'return this.items;');
  assert.equal(normalizeLine('const total = order.price * 2;', true), 'const I = I.I * 0;');
});

test('windows skip runs of one repeated line', () => {
  assert.equal(windows('a: 1,\n'.repeat(10), 6).length, 0);
  assert.equal(windows('a1\nb2\nc3\nd4\ne5\nf6\ng7\n', 6).length, 2);
});

test('mergeHits joins consecutive windows of one pair and keeps a pair once', () => {
  const hits = [1, 2, 3].map((i) => ({ file: 'a', start: i, end: i + 5, other: { file: 'b', start: i + 10, end: i + 15 } }));
  hits.push({ file: 'b', start: 11, end: 16, other: { file: 'a', start: 1, end: 6 } });
  const m = mergeHits(hits);
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].start, m[0].end, m[0].other.start, m[0].other.end], [1, 8, 11, 18]);
});

test('reuse-scan finds a copied block in the change, not code that was already there', () => {
  const root = repo({});
  write(root, 'src/orders.service.ts', SERVICE('Order'));
  write(root, 'src/old-copy.service.ts', SERVICE('Order'));
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
  assert.match(run('reuse/reuse-scan.mjs', { cwd: root }).stdout, /No repeated code/);
  write(root, 'src/customers.service.ts', SERVICE('Customer'));
  const r = run('reuse/reuse-scan.mjs', { cwd: root, args: ['--json'] });
  assert.ok(r.json.hits.some((h) => h.file === 'src/customers.service.ts' && /orders|old-copy/.test(h.other.file)), r.stdout);
  write(root, '.zero-friction/config.json', JSON.stringify({ reuse: { ignoreIdentifiers: true } }));
  const loose = run('reuse/reuse-scan.mjs', { cwd: root, args: ['--json'] });
  assert.ok(loose.json.hits.some((h) => h.lines >= 12), loose.stdout);
  write(root, '.zero-friction/config.json', JSON.stringify({ reuse: { scan: 'off' } }));
  assert.equal(run('reuse/reuse-scan.mjs', { cwd: root, args: ['--json'] }).json.hits.length, 0);
});

test('reuse-scan counts only added lines of an edited file', () => {
  const root = repo({});
  write(root, 'src/a.ts', SERVICE('Order'));
  write(root, 'src/b.ts', `${SERVICE('Order')}\nexport const x = 1;\n`);
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
  write(root, 'src/b.ts', `${SERVICE('Order')}\nexport const x = 2;\n`);
  assert.equal(run('reuse/reuse-scan.mjs', { cwd: root, args: ['--json'] }).json.hits.length, 0);
});

test('exit-gate stops once with the repeated code, then lets the turn end', () => {
  const root = repo({ commands: { affectedChecks: [] }, files: { unitTests: false } });
  write(root, 'src/orders.service.ts', SERVICE('Order'));
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
  write(root, 'src/customers.service.ts', SERVICE('Customer'));
  const input = { cwd: root, session_id: `reuse-${Date.now()}`, hook_event_name: 'Stop' };
  const r1 = run('hooks/exit-gate.mjs', { input });
  assert.equal(r1.json?.decision, 'block');
  assert.match(r1.json.reason, /src\/customers.service.ts:\d+-\d+ repeats src\/orders.service.ts/);
  assert.match(r1.json.reason, /Reuse: kept/);
  assert.equal(run('hooks/exit-gate.mjs', { input }).stdout, '');
});

test('write-guard stops a hand-written new file a generator creates, once', () => {
  const root = repo({ generators: [{ name: 'component', command: 'npx nx g @acme/tools:component <name>', creates: ['libs/ui/src/lib/*/*.component.ts'] }] });
  const input = (f) => ({ cwd: root, session_id: `g-${Date.now()}`, tool_name: 'Write', tool_input: { file_path: path.join(root, f) } });
  const first = input('libs/ui/src/lib/badge/badge.component.ts');
  const r = run('hooks/write-guard.mjs', { input: first });
  assert.equal(r.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /"component" generator[\s\S]*npx nx g @acme\/tools:component <name> --dry-run/);
  assert.equal(run('hooks/write-guard.mjs', { input: first }).stdout, '');
  assert.equal(run('hooks/write-guard.mjs', { input: input('libs/ui/src/lib/badge/badge.util.ts') }).stdout, '');
  write(root, 'libs/ui/src/lib/old/old.component.ts', 'x');
  assert.equal(run('hooks/write-guard.mjs', { input: input('libs/ui/src/lib/old/old.component.ts') }).stdout, '');
});

test('generators/list reads the config, Nx local plugins, Plop, mason, Gradle tasks and package scripts', () => {
  const root = repo({ generators: [{ name: 'crud', command: 'npm run gen:crud -- <entity>', creates: ['src/**/*.service.ts'] }] });
  write(root, 'nx.json', JSON.stringify({ generators: { '@nx/angular:component': { style: 'scss' } } }));
  write(root, 'tools/acme/package.json', JSON.stringify({ name: '@acme/tools' }));
  write(root, 'tools/acme/generators.json', JSON.stringify({ generators: { feature: { description: 'feature folder' } } }));
  write(root, 'plopfile.mjs', "export default (plop) => { plop.setGenerator('page', {}); };");
  write(root, 'mason.yaml', 'bricks:\n  widget:\n    path: bricks/widget\n');
  write(root, 'build.gradle.kts', 'tasks.register("generateClient") { }\ntasks.register("other") { }');
  write(root, 'package.json', JSON.stringify({ scripts: { 'gen:crud': 'node tools/crud.mjs', build: 'tsc' } }));
  const { config } = { config: normalizeConfig({ generators: [{ name: 'crud', command: 'npm run gen:crud -- <entity>', creates: ['src/**/*.service.ts'] }] }) };
  const names = detectGenerators(root, config).map((g) => `${g.name}=${g.command}`);
  for (const want of ['crud=npm run gen:crud -- <entity>', 'feature=npx nx g @acme/tools:feature', 'page=npx plop page', 'widget=mason make widget', 'generateClient=./gradlew generateClient']) assert.ok(names.includes(want), `${want}\n${names.join('\n')}`);
  assert.ok(!names.some((n) => n.startsWith('other=') || n.startsWith('build=')));
  assert.match(run('reuse/list-generators.mjs', { cwd: root }).stdout, /- feature: npx nx g @acme\/tools:feature \(preview: --dry-run\)/);
});

test('workspace-projects reads package workspaces, Gradle includes and Maven modules', () => {
  const root = repo({});
  write(root, 'package.json', JSON.stringify({ workspaces: ['apps/*', 'packages/**'] }));
  write(root, 'apps/web/package.json', JSON.stringify({ name: 'web' }));
  write(root, 'packages/ui/package.json', JSON.stringify({ name: '@x/ui' }));
  write(root, 'packages/nested/core/package.json', JSON.stringify({ name: '@x/core' }));
  assert.deepEqual(expandPatterns(root, ['apps/*', 'packages/**']), ['apps/web', 'packages/nested/core', 'packages/ui']);
  assert.deepEqual(readWorkspaces(root).map((p) => `${p.name}:${p.type}`), ['web:app', '@x/core:library', '@x/ui:library']);
  write(root, 'settings.gradle.kts', 'rootProject.name = "x"\ninclude(":services:orders", ":libs:common")\n');
  assert.deepEqual(readGradle(root).map((p) => p.path), ['services/orders', 'libs/common']);
  write(root, 'pom.xml', '<modules><module>api</module><module>core</module></modules>');
  assert.deepEqual(readMaven(root).map((p) => p.name), ['api', 'core']);
  const w = run('setup/workspace-projects.mjs', { cwd: root, args: ['--write', '--json'] });
  assert.equal(w.code, 0, w.stderr);
  assert.equal(w.json.from, 'workspaces');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.zero-friction/config.json'), 'utf8')).projects.length, 3);
});
