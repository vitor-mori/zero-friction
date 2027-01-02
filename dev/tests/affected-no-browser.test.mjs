import test from 'node:test';
import assert from 'node:assert/strict';
import { repo, write } from './helpers.mjs';
import { runAffectedTests } from '../../scripts/checks/affected.mjs';
import { missingBrowser, NO_BROWSER } from '../../scripts/checks/affected/missing-browser.mjs';

const LAUNCH = [
  'Error: browserType.launch: Executable doesn\'t exist at /home/u/.cache/ms-playwright/chromium-1200/chrome-linux/chrome',
  '╔═════════════════════════════════════════════════════════════════════════╗',
  '║ Looks like Playwright Test or Playwright was just installed or updated. ║',
  '║ Please run the following command to download new browsers:              ║',
  '║     npx playwright install                                              ║',
  '╚═════════════════════════════════════════════════════════════════════════╝',
].join('\n');

test('missingBrowser tells a run with no browser installed from a real failure', () => {
  assert.equal(missingBrowser(LAUNCH), true);
  assert.equal(missingBrowser(`${LAUNCH}\nAssertionError: expected 1 to be 2`), false, 'a real failure next to it stays a failure');
  assert.equal(missingBrowser('FAIL src/a.spec.ts > adds\nAssertionError: expected 1 to equal 2'), false);
  assert.equal(missingBrowser(''), false);
});

test('runAffectedTests skips a browser-mode run that found no browser, with its reason, and keeps real failures', () => {
  const root = repo({ commands: { affectedTests: 'node run.mjs {files}' } });
  write(root, 'launch.txt', LAUNCH);
  write(root, 'run.mjs', "import fs from 'node:fs';\nif (process.argv[2].includes('browser')) { console.error(fs.readFileSync('launch.txt', 'utf8')); process.exit(1); }\nconsole.error('AssertionError: expected 1 to be 2'); process.exit(1);\n");
  write(root, 'src/browser.spec.ts', '');
  let r = runAffectedTests({ root, config: { commands: { affectedTests: 'node run.mjs {files}' } }, files: ['src/browser.spec.ts'] });
  assert.deepEqual(r.failures, []);
  assert.deepEqual(r.skipped, ['node run.mjs {files}']);
  assert.equal(r.why['node run.mjs {files}'], NO_BROWSER);
  write(root, 'src/unit.spec.ts', '');
  r = runAffectedTests({ root, config: { commands: { affectedTests: 'node run.mjs {files}' } }, files: ['src/unit.spec.ts'] });
  assert.equal(r.failures.length, 1);
  assert.deepEqual(r.skipped, []);
});
