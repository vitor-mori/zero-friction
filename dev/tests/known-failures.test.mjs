import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo } from './helpers.mjs';
import { errorLines, errorLinesV1, addKnown, classify, readKnown, storeFile } from '../../scripts/checks/known-failures.mjs';

const stylish = (root, file, rule, line = 12) => `${root}/${file}\n  ${line}:5  error  Something is wrong  ${rule}\n\n✖ 1 problem (1 error, 0 warnings)\n`;

test('known failures keep the file and the rule of an ESLint stylish problem, but not its line and column', () => {
  const root = repo({});
  addKnown(root, { check: 'lint', output: stylish(root, 'src/a.ts', 'no-unused-vars'), reason: 'apart' });
  assert.deepEqual(classify(root, 'lint', stylish(root, 'src/a.ts', 'no-unused-vars', 40)).unknown, [], 'the same problem moved down the file');
  assert.equal(classify(root, 'lint', stylish(root, 'src/b.ts', 'no-unused-vars')).unknown.length, 1, 'the same rule in another file is new');
  assert.equal(classify(root, 'lint', stylish(root, 'src/a.ts', 'no-explicit-any')).unknown.length, 1, 'another rule in the same file is new');
  assert.equal(errorLines(stylish(root, 'src/my file.ts', 'r'), root)[0], '<root>/src/my file.ts <n>:<n> error Something is wrong r', 'a path with a space is a header too');
});

test('known failures keep TypeScript error codes and normalise only positions, durations and counts', () => {
  const root = repo({});
  const ts = (code, pos = '12,5') => `src/a.ts(${pos}): error ${code}: Type is wrong.\nFound 1 error in src/a.ts took 2.5s\n`;
  addKnown(root, { check: 'tsc', output: ts('TS2322'), reason: 'apart' });
  assert.deepEqual(classify(root, 'tsc', ts('TS2322', '80,1')).unknown, []);
  assert.equal(classify(root, 'tsc', ts('TS2345')).unknown.length, 1, 'another error code is new');
  assert.deepEqual(errorLines('src/b.ts:4:2 - error TS2304: x\n', root), ['src/b.ts:<n> - error TS2304: x']);
  assert.deepEqual(errorLines('✖ 5 problems (5 errors, 0 warnings)\n', root), ['✖ <n> problems (<n> errors, <n> warnings)']);
});

test('a record made before the line format changed (no v) still matches the same failure after the upgrade', () => {
  const root = repo({});
  const out = `src/a.ts(12,5): error TS2322: Type is wrong.\n${root}/src/b.ts\n  3:1  error  Bad  no-unused-vars\n`;
  const old = errorLinesV1(out, root);
  assert.notDeepEqual(old, errorLines(out, root), 'the two formats differ');
  fs.mkdirSync(path.dirname(storeFile(root)), { recursive: true });
  fs.writeFileSync(storeFile(root), JSON.stringify({ failures: [{ id: 'old1', check: 'tsc', reason: 'apart', since: '2026-12-01', expires: '2999-01-01', lines: old }] }));
  assert.deepEqual(classify(root, 'tsc', out).unknown, [], 'the accepted failure does not block again');
  assert.equal(classify(root, 'tsc', out).matched[0].id, 'old1');
  assert.equal(classify(root, 'tsc', `${out}src/c.ts(1,1): error TS2345: other\n`).unknown.length, 1, 'a new error still blocks');
  const rec = addKnown(root, { check: 'lint', output: out, reason: 'apart' });
  assert.equal(rec.v, 2, 'new records carry the format');
  assert.equal(readKnown(root).find((k) => k.id === rec.id).v, 2);
});
