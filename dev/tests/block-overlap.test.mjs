import test from 'node:test';
import assert from 'node:assert/strict';
import { repo, write, run } from './helpers.mjs';
import { planBlocks, blockOverlaps, globsOverlap, samplePath } from '../../scripts/delivery/ready/block-overlap.mjs';

const PLAN = (blocks) => `# d1 T\n\nSpecs: ui/select\nReason: r\n\n## Blocks\n\n${blocks}\n## State (updated at every stop)\n\nSummary: s\nPending decisions: none\nNext step: n\n`;
const block = (name, files, deps = 'none') => `### ${name}\nFiles: ${files}\nInterfaces: none\nDepends on: ${deps}\n\n- [ ] x (check: y)\n\n`;

test('planBlocks reads each block\'s Files and Depends on, braces kept', () => {
  assert.deepEqual(planBlocks(PLAN(block('a', 'libs/{ui,kit}/src/**, docs/x.md') + block('b', 'apps/**', 'a, c (after the tokens)'))), [
    { name: 'a', files: ['libs/{ui,kit}/src/**', 'docs/x.md'], dependsOn: [] },
    { name: 'b', files: ['apps/**'], dependsOn: ['a', 'c'] },
  ]);
});

test('globsOverlap by a file of the repository or by a sample path', () => {
  assert.equal(globsOverlap('libs/ui/**', 'libs/ui/src/select/*.ts'), 'libs/ui/src/select/*.ts');
  assert.equal(globsOverlap('libs/ui/src/*.ts', 'libs/ui/src/select/**'), null, 'direct files of src and the select folder');
  assert.equal(globsOverlap('libs/ui', 'libs/ui/src/a.ts'), 'libs/ui/src/a.ts', 'a plain folder names what is under it');
  assert.equal(globsOverlap('libs/**/*.scss', 'libs/ui/src/**', ['libs/ui/src/a/a.scss']), 'libs/ui/src/a/a.scss');
  assert.equal(globsOverlap('apps/**', 'libs/**'), null);
  assert.equal(samplePath('libs/{ui,kit}/**/*.ts'), 'libs/ui/zf-x/zf-x.ts');
});

test('blockOverlaps skips blocks in order, also through another block, and names the rest', () => {
  const plan = PLAN(block('tokens', 'libs/ui/src/tokens/**') + block('select', 'libs/ui/src/**', 'tokens') + block('chip', 'libs/ui/src/chip/**') + block('docs', 'docs/**') + block('late', 'libs/ui/src/chip/chip.ts', 'select'));
  const o = blockOverlaps(plan);
  assert.deepEqual(o.map((x) => `${x.a}+${x.b}`), ['select+chip', 'chip+late'], 'tokens and select run in order; chip overlaps both select and late');
});

test('ready.mjs overlaps prints the pairs and exits 1; readiness lists them while blocks remain', () => {
  const root = repo({ commands: {} });
  write(root, '.zero-friction/deliveries/d1/plan.md', PLAN(block('a', 'src/**') + block('b', 'src/a.ts')));
  let r = run('delivery/ready.mjs', { cwd: root, args: ['overlaps', 'd1'] });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /blocks a and b can run in parallel but both reach src\/a\.ts/);
  write(root, '.zero-friction/deliveries/d1/a.md', '# Block: a\n\nStatus: pending\n');
  r = run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] });
  assert.ok(r.json.items.some((i) => i.status === 'check' && /blocks a and b can run in parallel/.test(i.what)), JSON.stringify(r.json.items));
  write(root, '.zero-friction/deliveries/d1/plan.md', PLAN(block('a', 'src/**') + block('b', 'src/a.ts', 'a')));
  assert.equal(run('delivery/ready.mjs', { cwd: root, args: ['overlaps', 'd1'] }).code, 0);
});
