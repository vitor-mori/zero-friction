import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { repo, write, run, git, tmp } from './helpers.mjs';
import { integrate } from '../../scripts/delivery/integrate.mjs';
import { runOnBase } from '../../scripts/checks/on-base.mjs';
import { runFullCheck, fullCheckStatus, workingChanges } from '../../scripts/checks/full-check.mjs';
import { pushCommand, pushArgs } from '../../scripts/delivery/push.mjs';
import { applyMigration } from '../../scripts/docs/migrate-docs.mjs';
import { squashPlan } from '../../scripts/commits/commit.mjs';
import { assemble } from '../../scripts/delivery/assemble-delivery.mjs';
import { closePlan, unsentEvidence } from '../../scripts/delivery/close-plan.mjs';
import { addRecord } from '../../scripts/tracker/issue-updates.mjs';
import { added, removed } from '../../scripts/delivery/records.mjs';
import { parseFindings, runChangedLines } from '../../scripts/checks/changed-lines.mjs';
import { initDelivery } from '../../scripts/delivery/init-delivery.mjs';
import { memoryBackupDir } from '../../scripts/memory/machine-memory.mjs';
import { readJsonOr, today } from '../../scripts/lib/files.mjs';
import { loadConfig, evidenceDir, normalizeConfig } from '../../scripts/lib/config.mjs';

const commitFile = (root, file, text, msg = file) => { write(root, file, text); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', msg); };

test('integrate puts the main checkout back on its branch after a successful integration', () => {
  const root = repo({});
  git(root, 'checkout', '-q', '-b', 'DEV-1');
  commitFile(root, 'a.txt', 'work\n');
  git(root, 'checkout', '-q', '-b', 'other', 'main');
  const r = integrate(root, 'DEV-1', 'main', 'Deliver DEV-1', true, {}, { current: root });
  assert.equal(r.done, true);
  assert.equal(r.restored, 'other');
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'other');
  assert.equal(git(root, 'show', 'main:a.txt'), 'work');
});

test('on-base runs on the commit the branch started from, not the base branch\'s newer tip', () => {
  const root = repo({});
  git(root, 'checkout', '-q', '-b', 'DEV-2');
  commitFile(root, 'mine.txt', 'x\n');
  git(root, 'checkout', '-q', 'main');
  commitFile(root, 'bad.flag', 'newer work on main\n');
  git(root, 'checkout', '-q', 'DEV-2');
  const cmd = `node -e "process.exit(require('fs').existsSync('bad.flag') ? 1 : 0)"`;
  const r = runOnBase(root, { gitHost: { baseBranch: 'main' } }, cmd);
  assert.equal(r.ok, true, r.output);
  assert.match(r.base, /where this branch started/);
  assert.equal(runOnBase(root, {}, cmd, { base: 'main' }).ok, false, '--base still wins');
});

test('a pass with an untracked file is recorded for the tree that holds it, not for HEAD', () => {
  const root = repo({});
  const config = { commands: { fullCheck: [{ name: 'ok', run: 'node -e "0"' }] } };
  write(root, 'new-file.js', 'x\n');
  write(root, '.zero-friction/scratch.json', '{}\n');
  assert.deepEqual(workingChanges(root), ['?? new-file.js']);
  const r = runFullCheck(root, config);
  assert.equal(r.stamped, true); assert.equal(r.uncommitted, true); assert.match(r.note, /git add new-file\.js/);
  assert.equal(fullCheckStatus(root, config, { committed: true }).stamped, false, 'HEAD lacks the file the checks read');
  assert.equal(fullCheckStatus(root, config).stamped, true);
  git(root, 'add', 'new-file.js'); git(root, 'commit', '-qm', 'new');
  assert.equal(fullCheckStatus(root, config, { committed: true }).stamped, true, 'the commit made from it has the pass');
  fs.rmSync(path.join(root, 'new-file.js'));
  assert.equal(runFullCheck(root, config).stamped, true, 'the plugin folder does not count');
});

test('push: a branch name never reaches a shell unquoted, and git runs with arguments', () => {
  const root = repo({});
  const evil = 'a$(touch pwned)b';
  const cmd = pushCommand(root, { gitHost: { push: 'echo {branch} "{remoteBranch}" {force}' } }, evil, true);
  const printed = execSync(cmd, { cwd: root, encoding: 'utf8' }).trim();
  assert.equal(printed, `${evil} ${evil} --force`);
  assert.equal(fs.existsSync(path.join(root, 'pwned')), false);
  assert.deepEqual(pushArgs(root, { worktree: { remotePrefix: 'f/' } }, 'DEV 1', false), ['push', '-u', 'origin', 'DEV 1:refs/heads/f/DEV 1']);
  assert.match(pushCommand(root, {}, 'DEV-1', false), /^git push -u origin DEV-1:refs\/heads\/DEV-1$/);
});

test('migrate-docs refuses paths outside the project and never removes a source that holds a target', () => {
  const root = repo({});
  assert.throws(() => applyMigration(root, { entries: [{ kind: 'delete', source: '../outside' }] }), /not a path inside the project/);
  assert.throws(() => applyMigration(root, { entries: [{ kind: 'delete', source: '.' }] }), /not a path inside the project/);
  assert.throws(() => applyMigration(root, { entries: [{ kind: 'spec', source: 'a.md', target: '/tmp/x/spec.md' }] }), /not a path inside the project/);
  write(root, 'docs/old.md', '# Old\n\nText.\n');
  const r = applyMigration(root, { entries: [{ kind: 'spec', source: 'docs', target: 'docs/specs/a/b/spec.md' }] });
  assert.ok(fs.existsSync(path.join(root, 'docs/specs/a/b/spec.md')), 'the target survives');
  assert.deepEqual(r.removed, []);
  assert.equal(r.kept[0].source, 'docs');
});

test('commit squash refuses with staged changes or fewer than two commits, and names the way back', () => {
  const root = repo({ commits: { convention: 'none' } });
  const { config } = loadConfig(root);
  git(root, 'checkout', '-q', '-b', 'DEV-3');
  commitFile(root, 'one.txt', '1\n');
  assert.match(squashPlan(root, config).problem, /nothing to join/);
  commitFile(root, 'two.txt', '2\n');
  write(root, 'staged.txt', 's\n'); git(root, 'add', 'staged.txt');
  assert.match(squashPlan(root, config).problem, /Staged changes/);
  git(root, 'rm', '-q', '--cached', 'staged.txt'); fs.rmSync(path.join(root, 'staged.txt'));
  const head = git(root, 'rev-parse', 'HEAD');
  const msg = write(tmp('zf-msg-'), 'msg.txt', 'Joined work\n');
  const r = run('commits/commit.mjs', { args: ['squash', '--file', msg], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`ORIG_HEAD[\\s\\S]*git reset --soft ${head}`));
  assert.equal(git(root, 'rev-list', '--count', 'main..HEAD'), '1');
});

test('assemble-delivery tells a failed merge without conflict apart from a conflict', () => {
  const root = repo({});
  git(root, 'checkout', '-q', '-b', 'blk');
  commitFile(root, 'x.txt', 'from the block\n');
  git(root, 'checkout', '-q', 'main');
  const first = assemble(root, 'D1', [], 'main');
  write(first.worktree, 'x.txt', 'untracked in the way\n');
  const r = assemble(root, 'D1', ['blk'], 'main');
  assert.equal(r.conflict, null);
  assert.equal(r.failed.branch, 'blk');
  assert.match(r.failed.error, /untracked|overwritten/i);
});

test('close-plan refuses to delete evidence that was never attached, until attach records it', () => {
  const root = repo({ tracker: { kind: 'jira' } });
  const { config } = loadConfig(root);
  initDelivery(root, config, 'DLV-9', 'Work', [], ['main']);
  assert.equal(unsentEvidence(root, config, 'DLV-9'), null, 'no evidence: nothing to lose');
  write(evidenceDir(root, config, 'DLV-9'), 'shot.png', 'png');
  const r = closePlan(root, config, 'DLV-9');
  assert.equal(r.closed, false);
  assert.ok(r.problems.some((p) => /never attached/.test(p)));
  addRecord(root, 'DLV-9', { event: 'merged', action: 'evidence' });
  assert.equal(unsentEvidence(root, config, 'DLV-9'), null);
  assert.equal(unsentEvidence(root, normalizeConfig({ evidence: { attachTo: 'none' } }), 'DLV-9'), null, 'nowhere to send it');
});

test('records read added and removed lines against HEAD when there is no base', () => {
  const root = repo({});
  write(root, 'README.md', '# changed\n');
  assert.deepEqual(added(root, null, 'README.md'), ['# changed']);
  assert.deepEqual(removed(root, null, 'README.md'), ['# test']);
});

test('changed-lines: findings in paths with spaces or accents, and --base moves the files too', () => {
  const root = repo({});
  write(root, 'src/my file.ts', 'a\n'); write(root, 'src/ação.ts', 'b\n');
  const f = parseFindings(`src/my file.ts:3:1 error one\nsrc/ação.ts(4,2): error two\n${root}/src/my file.ts\n  7:1  error three\n`, root);
  assert.deepEqual(f.map((x) => [x.file, x.line]), [['src/my file.ts', 3], ['src/ação.ts', 4], ['src/my file.ts', 7]]);
  const r2 = repo({});
  git(r2, 'checkout', '-q', '-b', 'DEV-4');
  commitFile(r2, 'a.js', 'a\n'); commitFile(r2, 'b.js', 'b\n');
  const config = { commands: { changedLines: [{ name: 'echo', run: `node -e "for (const f of process.argv.slice(1)) console.log(f + ':1: finding')" {files}` }] } };
  assert.deepEqual(runChangedLines(r2, config).findings.map((x) => x.file).sort(), ['a.js', 'b.js']);
  assert.deepEqual(runChangedLines(r2, config, { base: 'HEAD~1' }).findings.map((x) => x.file), ['b.js']);
});

test('init-delivery checks block names before it makes the folder', () => {
  const root = repo({});
  const { config } = loadConfig(root);
  assert.throws(() => initDelivery(root, config, 'DLV-5', 't', [], ['bad name']), /Invalid block name/);
  assert.throws(() => initDelivery(root, config, 'DLV-5', 't', [], ['plan']), /Invalid block name/);
  assert.throws(() => initDelivery(root, config, 'DLV-5', 't', [], ['a', 'a']), /given twice/);
  assert.equal(fs.existsSync(path.join(root, '.zero-friction/deliveries/DLV-5')), false);
});

test('memory backups go to the person\'s zero-friction folder; shared file helpers', () => {
  const home = tmp('zf-cfg-');
  assert.ok(memoryBackupDir({ ZF_CONFIG_HOME: home }).startsWith(path.join(home, 'memory-backup')));
  assert.equal(readJsonOr(path.join(home, 'none.json'), 7), 7);
  write(home, 'bad.json', '{ nope');
  assert.equal(readJsonOr(path.join(home, 'bad.json')), null);
  assert.equal(today(new Date('2026-01-02T10:00:00Z')), '2026-01-02');
});

test('assemble-delivery skips a block branch removed after its merge, and still refuses one never merged', () => {
  const root = repo({});
  git(root, 'checkout', '-q', '-b', 'blk-a');
  commitFile(root, 'a.txt', 'a\n');
  git(root, 'checkout', '-q', 'main');
  const first = assemble(root, 'D2', ['blk-a'], 'main');
  assert.deepEqual(first.merged, ['blk-a']);
  git(root, 'branch', '-q', '-D', 'blk-a');
  const again = assemble(root, 'D2', ['blk-a'], 'main');
  assert.deepEqual(again.alreadyMerged, ['blk-a']);
  assert.equal(again.conflict, null);
  assert.throws(() => assemble(root, 'D2', ['blk-never'], 'main'), /Branch blk-never not found/);
});

test('ready.mjs run in the delivery worktree with --dir reads that tree and the plan of the other checkout', () => {
  const root = repo({ files: { unitFolders: false, unitTests: false } });
  write(root, '.git/info/exclude', '.zero-friction/deliveries/\n');
  write(root, '.zero-friction/deliveries/D3/plan.md', '# D3 Work\n\nSpecs: x\nReason: r\n\n## State\n\nReviewed: 2999-01-01T00:00:00Z by me\n');
  const wt = path.join(tmp('zf-dwt-'), 'delivery-D3');
  git(root, 'worktree', 'add', '-q', '-b', 'delivery/D3', wt, 'main');
  commitFile(wt, 'docs/adr/0001-choice.md', '# Choice\n');
  const dir = path.join(root, '.zero-friction/deliveries/D3');
  const inWt = run('delivery/ready.mjs', { cwd: wt, args: ['D3', '--json', '--dir', dir] });
  assert.ok(inWt.json.items.some((i) => /decision record docs\/adr\/0001-choice\.md/.test(i.what)), 'the delivery branch\'s own changes are read');
  const inPlan = run('delivery/ready.mjs', { cwd: root, args: ['D3', '--json', '--dir', dir] });
  assert.ok(!inPlan.json.items.some((i) => /0001-choice/.test(i.what)), 'the plan\'s checkout does not have them');
});
