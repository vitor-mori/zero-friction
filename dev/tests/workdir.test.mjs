import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { workRoot, roundDir, outWarning, listRounds, cleanRounds } from '../evals/workdir.mjs';
import { tmp } from './helpers.mjs';

test('work folder: ZF_WORK_DIR or the system temp, never beside the repo', () => {
  assert.equal(workRoot({ ZF_WORK_DIR: '/x/work' }), path.resolve('/x/work'));
  assert.equal(workRoot({}), path.join(os.tmpdir(), 'zero-friction'));
  assert.match(outWarning('/dev-root/edd5', '/dev-root/zero-friction'), /sits next to the repo/);
  assert.match(outWarning('/dev-root/zero-friction/edd', '/dev-root/zero-friction'), /inside the plugin repo/);
  assert.equal(outWarning('/tmp/elsewhere/edd', '/dev-root/zero-friction'), '');
  assert.equal(outWarning(undefined, '/dev-root/zero-friction'), '');
});

test('rounds: prepare starts a dated round, later commands use the newest, clean keeps the newest', () => {
  const root = tmp('zf-work-');
  assert.throws(() => roundDir({ root }), /No EDD round yet/);
  const a = roundDir({ root, starts: true, now: new Date(2026, 0, 2, 3, 4, 5) });
  assert.equal(path.basename(a), '2026-01-02-030405');
  fs.mkdirSync(a, { recursive: true });
  const b = roundDir({ root, starts: true, label: 'cov a', now: new Date(2026, 0, 3) });
  assert.equal(path.basename(b), '2026-01-03-000000-cov-a');
  fs.mkdirSync(b, { recursive: true });
  assert.equal(roundDir({ root }), b);
  assert.equal(roundDir({ root, round: 'latest', starts: true }), b, 'a baseline joins the newest round');
  assert.equal(roundDir({ root, out: 'rel/dir' }), path.resolve('rel/dir'));
  fs.mkdirSync(path.join(root, 'runs', 'edd'), { recursive: true });
  assert.deepEqual(listRounds(root), [path.basename(b), path.basename(a)], 'folders not named by date are not rounds');
  assert.deepEqual(cleanRounds(1, root), [path.basename(a)]);
  assert.ok(fs.existsSync(path.join(root, 'runs', 'edd')), 'clean leaves them alone');
  assert.equal(roundDir({ root }), b);
  cleanRounds(0, root);
  assert.throws(() => roundDir({ root }), /No EDD round yet/);
});

test('ran.mjs: order with --before, --not, and exit 77 without a trace', async () => {
  const { spawnSync } = await import('node:child_process');
  const ran = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'evals', 'ran.mjs');
  const dir = tmp('zf-ran-');
  const run = (...a) => spawnSync(process.execPath, [ran, ...a], { cwd: dir }).status;
  assert.equal(run('x', '--tool', 'Skill'), 77);
  fs.mkdirSync(path.join(dir, '.edd'));
  const use = (skill) => ({ type: 'tool_use', name: 'Skill', input: { skill } });
  fs.writeFileSync(path.join(dir, '.edd/trace.jsonl'), JSON.stringify({ message: { content: [use('zero-friction:handling-requests'), use('zero-friction:generating-code')] } }) + '\n');
  assert.equal(run('handling-requests', '--tool', 'Skill', '--before', 'generating-code'), 0);
  assert.equal(run('generating-code', '--tool', 'Skill', '--before', 'handling-requests'), 1);
  assert.equal(run('running-evals', '--tool', 'Skill', '--not'), 0);
  assert.equal(run('running-evals', '--tool', 'Skill'), 1);
});
