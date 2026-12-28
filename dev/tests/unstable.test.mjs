import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { nativeCrash, shCheck } from '../../scripts/lib/run.mjs';
import { readUnstable, summarize } from '../../scripts/checks/unstable.mjs';
import { repo, write } from './helpers.mjs';

const posix = process.platform !== 'win32';

test('nativeCrash names Windows crash codes, signals and shell 128+signal codes, nothing else', () => {
  assert.match(nativeCrash({ ok: false, code: 3221225477 }), /0xC0000005/);
  assert.match(nativeCrash({ ok: false, code: -1073741819 }), /0xC0000005/);
  assert.match(nativeCrash({ ok: false, code: 3221225725 }), /stack overflow/);
  assert.equal(nativeCrash({ ok: false, code: null, signal: 'SIGSEGV' }), 'SIGSEGV');
  assert.equal(nativeCrash({ ok: false, code: 1 }), null);
  assert.equal(nativeCrash({ ok: false, code: 2 }), null);
  assert.equal(nativeCrash({ ok: true, code: 0 }), null);
  assert.equal(nativeCrash({ ok: false, code: null, signal: 'SIGTERM' }), null);
  if (posix) assert.equal(nativeCrash({ ok: false, code: 139 }), 'SIGSEGV');
});

// A tool that crashes on its first run and passes on the next, like oxfmt 0.84 on Windows now and then.
function flaky(dir, { crashes = 1, code = 0 } = {}) {
  write(dir, 'tool.mjs', `import fs from 'node:fs';
const f = new URL('./count', import.meta.url);
const n = fs.existsSync(f) ? Number(fs.readFileSync(f, 'utf8')) : 0;
fs.writeFileSync(f, String(n + 1));
if (n < ${crashes}) process.kill(process.pid, 'SIGSEGV');
process.exit(${code});
`);
  return `node ${JSON.stringify(path.join(dir, 'tool.mjs'))}`;
}

test('shCheck runs a crashed check once more and records it', { skip: !posix }, () => {
  const dir = repo();
  const r = shCheck(flaky(dir), dir, 30000);
  assert.equal(r.ok, true);
  assert.equal(r.retried, true);
  assert.equal(r.crash, 'SIGSEGV');
  assert.match(r.output, /crashed \(SIGSEGV\); ran once more: passed/);
  const rows = summarize(readUnstable(dir));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].passedOnRetry, 1);
});

test('shCheck fails when the check crashes twice, and never retries an ordinary failure', { skip: !posix }, () => {
  const dir = repo();
  const twice = shCheck(flaky(dir, { crashes: 2 }), dir, 30000);
  assert.equal(twice.ok, false);
  assert.match(twice.output, /failed again/);
  const dir2 = repo();
  const failing = shCheck(flaky(dir2, { crashes: 0, code: 1 }), dir2, 30000);
  assert.equal(failing.ok, false);
  assert.equal(failing.retried, undefined);
  assert.equal(fs.readFileSync(path.join(dir2, 'count'), 'utf8'), '1');
  assert.equal(readUnstable(dir2).length, 0);
});

test('unstable.mjs lists the crashes', { skip: !posix }, () => {
  const dir = repo();
  shCheck(flaky(dir), dir, 30000);
  const out = spawnSync(process.execPath, [path.resolve('scripts/checks/unstable.mjs')], { cwd: dir, encoding: 'utf8' });
  assert.equal(out.status, 0);
  assert.match(out.stdout, /1 crash\(es\) \(SIGSEGV\), 1 passed on the retry/);
});
