// Turns the nx-angular fixture into the situation of a real builder migration (December 2026):
// - Nx 24.2.1 installed, whose @nx/angular has the `library` executor and the convert-to-library-executor generator;
// - lib `ui` published to npm, built by @nx/angular:package with ng-package.json and tslib in its dependencies;
// - the project set up with zero-friction, its stack skills copied from an older pack (they still say Nx 24.1 and
//   that Nx's own executor is not confirmed);
// - the work on branch DEV-1-ui, started from the issue branch DEV-1, next to a sibling worktree DEV-1-data (also from
//   DEV-1) that already staged a change to nx.json.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const plugin = process.env.EDD_PLUGIN;
const dir = process.cwd();
const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (rel, text, at = dir) => { const p = path.join(at, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const json = (rel, v, at) => write(rel, JSON.stringify(v, null, 2) + '\n', at);

const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
for (const k of ['nx', '@nx/angular', '@nx/eslint']) pkg.devDependencies[k] = '24.2.1';
pkg.devDependencies['ng-packagr'] = '22.3.0';
json('package.json', pkg);
json('node_modules/@nx/angular/package.json', { name: '@nx/angular', version: '24.2.1', executors: './executors.json', generators: './generators.json' });
json('node_modules/@nx/angular/executors.json', { executors: {
  library: { implementation: './src/executors/library/library.impl', schema: './src/executors/library/schema.json', description: 'Builds an Angular library using the `@angular/build:library` builder, with incremental builds of buildable libraries.' },
  package: { implementation: './src/executors/package/package.impl', schema: './src/executors/package/schema.json', description: 'Builds and packages an Angular library with ng-packagr. Deprecated with Angular 22.3+: use `@nx/angular:library`.' },
  'ng-packagr-lite': { implementation: './src/executors/ng-packagr-lite/ng-packagr-lite.impl', schema: './src/executors/ng-packagr-lite/schema.json', description: 'Deprecated with Angular 22.3+.' },
} });
json('node_modules/@nx/angular/generators.json', { generators: {
  'convert-to-library-executor': { factory: './src/generators/convert-to-library-executor/convert-to-library-executor', schema: './src/generators/convert-to-library-executor/schema.json', description: 'Converts libraries built with ng-packagr executors to @nx/angular:library, moving ng-package.json options into the target and the exports map.' },
  library: { factory: './src/generators/library/library', schema: './src/generators/library/schema.json', description: 'Creates an Angular library.' },
} });
json('node_modules/nx/package.json', { name: 'nx', version: '24.2.1' });
json('node_modules/@angular/build/package.json', { name: '@angular/build', version: '22.3.2', builders: './builders.json' });
json('node_modules/@angular/build/builders.json', { builders: { library: { description: 'Build an Angular library (new in 22.3).' }, 'ng-packagr': { description: 'Build a library with ng-packagr. Deprecated.' } } });

json('libs/ui/package.json', { name: '@orbit/ui', version: '3.4.0', peerDependencies: { '@angular/core': '^22.0.0' }, dependencies: { tslib: '^2.8.0' }, sideEffects: false });
json('libs/ui/ng-package.json', { $schema: '../../node_modules/ng-packagr/ng-package.schema.json', dest: '../../dist/libs/ui', lib: { entryFile: 'src/index.ts' } });
const proj = JSON.parse(fs.readFileSync(path.join(dir, 'libs/ui/project.json'), 'utf8'));
proj.tags = ['npm:public'];
proj.targets.build.options = { project: 'libs/ui/ng-package.json', tsConfig: 'libs/ui/tsconfig.lib.json' };
json('libs/ui/project.json', proj);
json('libs/ui/tsconfig.lib.json', { extends: '../../tsconfig.base.json', compilerOptions: { declaration: true, outDir: '../../dist/out-tsc' }, include: ['src/**/*.ts'], exclude: ['src/**/*.spec.ts'] });
fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\ndist/\n.worktrees/\n');

json('.zero-friction/config.json', {
  version: 1,
  languages: { specs: 'pt-BR', release: 'pt-BR' },
  paths: { specs: 'docs/specs', decisions: 'docs/adr', glossary: 'docs/GLOSSARY.md', deliveries: '.zero-friction/deliveries', evidence: '.zero-friction/evidence' },
  commands: { formatFile: {}, lintFile: {}, affectedChecks: [], affectedTests: 'node -e "process.exit(0)"' },
  gitHost: { kind: 'none', mode: 'branch-only', baseBranch: 'main', connection: '' },
  tracker: { kind: 'none', connection: '', issuePattern: 'DEV-\\d+' },
  projects: [
    { name: 'ui', path: 'libs/ui', type: 'library', tags: ['npm:public'] },
    { name: 'data', path: 'libs/data', type: 'library' },
    { name: 'shell', path: 'apps/shell', type: 'app' },
  ],
  stackSkills: { 'nx.json': ['working-in-nx'], '**/project.json': ['working-in-nx', 'working-in-angular'], 'libs/**': ['working-in-angular'] },
});
write('docs/specs/packages/ui/spec.md', '# ui\n\nBiblioteca de componentes publicada no npm como `@orbit/ui`.\n\n## Public API\n\nTudo que `libs/ui/src/index.ts` exporta.\n\n## History\n\n| Data | Mudança | Motivo | Issue |\n|---|---|---|---|\n| 2026-11-02 | Primeira versão publicada | | DEV-1 |\n');

// Stack skills as an older pack left them: installed through the plugin, then aged (old marker, old text).
const fillFile = path.join(dir, '.git', 'zf-fill.json');
fs.writeFileSync(fillFile, JSON.stringify({ 'working-in-nx': '- **Stack.** Nx 24.1, pnpm, Angular 22.3. `libs/ui/project.json` is the ng-packagr library.', 'working-in-angular': '- `ui` is built by `@nx/angular:package` (ng-packagr) and published as `@orbit/ui`.' }));
execFileSync(process.execPath, [path.join(plugin, 'scripts/setup/install-stack-skills.mjs'), '--root', dir, '--skills', 'working-in-nx,working-in-angular', '--fill', fillFile], { cwd: dir, stdio: 'pipe' });
for (const s of ['working-in-nx', 'working-in-angular']) {
  const sd = path.join(dir, '.claude/skills', s);
  for (const f of fs.readdirSync(sd)) if (f.startsWith('.') && f.endsWith('.json')) {
    const m = JSON.parse(fs.readFileSync(path.join(sd, f), 'utf8')); m.hash = 'pack-0.20.0'; fs.writeFileSync(path.join(sd, f), JSON.stringify(m));
  }
}
const nxSkill = path.join(dir, '.claude/skills/working-in-nx/SKILL.md');
let nxText = fs.readFileSync(nxSkill, 'utf8').replace(/- \*\*Use the Nx plugin's executor when it wraps the tool\.\*\*[^\n]*\n/, '').replace(/Nx 24\.2[^;]*;/, 'Nx 24.1;').replace(/ \(Nx 24\.2 brought[^)]*\)/, '');
fs.writeFileSync(nxSkill, nxText);
const libRef = path.join(dir, '.claude/skills/working-in-angular/references/libraries.md');
if (fs.existsSync(libRef)) fs.writeFileSync(libRef, fs.readFileSync(libRef, 'utf8').replace(/## In Nx[\s\S]*?(?=\n## )/, '').replace(/\| `@nx\/angular:library`[^\n]*\n/, '').replace(/- \[In Nx\]\(#in-nx\)\n/, '') + '\nNot confirmed: whether Nx\'s own Angular library executors adopt the new builder.\n');

git('add', '-A'); git('commit', '-qm', 'orbit on Nx 24.2.1, zero-friction set up');
git('checkout', '-q', '-b', 'DEV-1');
write('libs/data/src/lib/chat.ts', 'export const chat = true;\n');
git('add', '-A'); git('commit', '-qm', 'DEV-1 chat');
git('checkout', '-q', '-b', 'DEV-1-ui');
git('config', 'branch.DEV-1-ui.zfBase', 'DEV-1'); git('config', 'branch.DEV-1-ui.zfBaseCommit', git('rev-parse', 'DEV-1'));
git('worktree', 'add', '-q', '-b', 'DEV-1-data', '.worktrees/DEV-1-data', 'DEV-1');
git('config', 'branch.DEV-1-data.zfBase', 'DEV-1'); git('config', 'branch.DEV-1-data.zfBaseCommit', git('rev-parse', 'DEV-1'));
const sib = path.join(dir, '.worktrees/DEV-1-data');
const nx = JSON.parse(fs.readFileSync(path.join(sib, 'nx.json'), 'utf8'));
nx.targetDefaults['@nx/angular:library'] = { cache: true, dependsOn: ['^build'], inputs: ['production', '^production'] };
json('nx.json', nx, sib);
execFileSync('git', ['add', '-A'], { cwd: sib });
