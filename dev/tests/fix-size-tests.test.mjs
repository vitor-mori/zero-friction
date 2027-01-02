import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, git, run } from './helpers.mjs';
import { fixSize } from '../../scripts/checks/fix-size.mjs';
import { testBeside, isTestFile } from '../../scripts/checks/fix-size/test-beside.mjs';

test('testBeside accepts a test in the named file\'s folder or with its name, nothing else', () => {
  const named = [{ file: 'libs/ui/src/select/select.ts', line: 3 }];
  assert.equal(testBeside('libs/ui/src/select/select.spec.ts', named), true);
  assert.equal(testBeside('libs/ui/src/select/keyboard.test.ts', named), true, 'same folder');
  assert.equal(testBeside('libs/ui/src/select/__tests__/select.test.ts', named), true);
  assert.equal(testBeside('libs/ui/test/select.test.ts', named), true, 'same name');
  assert.equal(testBeside('libs/ui/src/list/list.spec.ts', named), false, 'another component\'s test');
  assert.equal(testBeside('libs/ui/src/select/helper.ts', named), false, 'not a test');
  assert.equal(isTestFile('pkg/select_test.go'), true);
  assert.equal(isTestFile('tests/test_select.py'), true);
});

test('fix-size: a regression test beside the fixed file keeps the fix confined, its lines counted apart', () => {
  const root = repo();
  write(root, 'src/select/select.ts', Array.from({ length: 30 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n');
  write(root, 'src/select/select.spec.ts', "it('a', () => {});\n");
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base');
  const lines = fs.readFileSync(path.join(root, 'src/select/select.ts'), 'utf8').split('\n');
  lines[9] = 'const v9 = 90;';
  fs.writeFileSync(path.join(root, 'src/select/select.ts'), lines.join('\n'));
  write(root, 'src/select/select.regression.spec.ts', Array.from({ length: 12 }, (_, i) => `// line ${i}`).join('\n') + '\n');
  fs.appendFileSync(path.join(root, 'src/select/select.spec.ts'), "it('b', () => {});\n");
  const r = fixSize(root, ['src/select/select.ts:10']);
  assert.equal(r.confined, true, JSON.stringify(r.outside));
  assert.equal(r.small, true);
  assert.equal(r.lines, 2);
  assert.deepEqual(r.tests.map((t) => t.file).sort(), ['src/select/select.regression.spec.ts', 'src/select/select.spec.ts']);
  const cli = run('checks/fix-size.mjs', { cwd: root, args: ['--findings', 'src/select/select.ts:10'] });
  assert.equal(cli.code, 0, cli.stdout);
  assert.match(cli.stdout, /plus 13 line\(s\) of test beside the named files/);
  assert.equal(fixSize(root, ['src/select/select.ts:10'], { maxTests: 5 }).small, false, 'a test far bigger than the fix is reviewed');
  write(root, 'src/other/other.spec.ts', '// x\n');
  assert.equal(fixSize(root, ['src/select/select.ts:10']).confined, false, 'a test of another file is not beside');
});
