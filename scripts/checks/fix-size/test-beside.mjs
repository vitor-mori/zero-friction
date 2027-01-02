// Whether a changed file is a test written for a file a finding named: a regression test added with the fix is part of
// the fix, so it does not send the fixes to a second review (principle 4: one test for a two-line fix cost a whole
// reviewer round). A test file counts when its name is a test's (foo.test.ts, foo.spec.ts, foo_test.go, test_foo.py,
// FooTest.java, FooTests.cs, a file under __tests__/, test/, tests/ or spec/) and it sits in a named file's folder,
// or its name, without the test marks, is the named file's.
import path from 'node:path';

const TEST_NAME = /([._-](test|spec)s?\.[^.]+$)|(^test_)|((Test|Tests|Spec|IT)\.(java|kt|scala|cs|groovy|swift)$)/;
const TEST_DIR = /(^|\/)(__tests__|tests?|spec|src\/test)\//;

export function isTestFile(file) {
  const f = String(file).replace(/\\/g, '/');
  return TEST_NAME.test(path.posix.basename(f)) || TEST_DIR.test(f);
}

// The file's name without its extension and test marks: foo.test.ts, test_foo.py, FooTest.java → foo.
export function stemOf(file) {
  let b = path.posix.basename(String(file).replace(/\\/g, '/'));
  b = b.replace(/\.[^.]+$/, '').replace(/([._-](test|spec)s?)$/i, '').replace(/^test_/, '').replace(/(Tests?|Spec|IT)$/, '');
  return b.replace(/\.[^.]+$/, '').toLowerCase();
}

// True when `file` is a test beside one of the `named` files ([{ file }]).
export function testBeside(file, named) {
  if (!isTestFile(file)) return false;
  const f = String(file).replace(/\\/g, '/');
  const dir = path.posix.dirname(f).replace(/(^|\/)__tests__$/, '');
  const stem = stemOf(f);
  return named.some((n) => {
    if (isTestFile(n.file)) return n.file === f;
    const nd = path.posix.dirname(n.file);
    return dir === nd || dir.endsWith(`/${nd}`) || stem === stemOf(n.file);
  });
}
