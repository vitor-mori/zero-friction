import test from 'node:test';
import assert from 'node:assert/strict';
import { repo, write, git, run } from './helpers.mjs';
import { nextAdrNumber } from '../../scripts/docs/spec-layout/next-adr.mjs';

test('next-adr counts the working tree and every local branch, and names numbers used twice', () => {
  const root = repo({ paths: { decisions: 'docs/adr' }, projects: [{ name: 'kit', path: 'libs/kit', type: 'library', decisions: 'libs/kit/docs/adr' }] });
  assert.deepEqual(nextAdrNumber(root, 'docs/adr'), { dir: 'docs/adr', next: '0001', highest: null, duplicates: [] });
  write(root, 'docs/adr/0001-a.md', '#\n');
  write(root, 'docs/adr/README.md', '#\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'a');
  git(root, 'checkout', '-q', '-b', 'other');
  write(root, 'docs/adr/0002-b.md', '#\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'b');
  git(root, 'checkout', '-q', 'main');
  write(root, 'docs/adr/0002-c.md', '#\n');
  const r = nextAdrNumber(root, 'docs/adr');
  assert.equal(r.next, '0003', 'the other branch holds 0002');
  assert.deepEqual(r.duplicates, [{ number: '0002', files: [{ file: '0002-c.md', where: 'working tree' }, { file: '0002-b.md', where: 'other' }] }]);
  const cli = run('docs/spec-layout.mjs', { cwd: root, args: ['next-adr'] });
  assert.equal(cli.code, 0, cli.stderr);
  assert.match(cli.stdout, /^0003 in docs\/adr\/ \(highest in use: 0002\): docs\/adr\/0003-<kebab-title>\.md\nnumber 0002 is used twice: 0002-c\.md, 0002-b\.md \(on other\)/);
  assert.match(run('docs/spec-layout.mjs', { cwd: root, args: ['next-adr', '--for', 'libs/kit/src/a.ts'] }).stdout, /^0001 in libs\/kit\/docs\/adr\//);
});
