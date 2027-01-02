import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PLUGIN, tmp, write, run } from './helpers.mjs';
import { release, check, manifests, ReleaseError } from '../release.mjs';

// A copy of the plugin's manifests and spec, so the release runs on files of the real shape.
function copy() {
  const root = tmp('zf-release-');
  for (const f of ['package.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', '.codex-plugin/plugin.json', 'dev/SPEC.md']) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.copyFileSync(path.join(PLUGIN, f), path.join(root, f));
  }
  return root;
}
const versionOf = (root, f) => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')).version;

test('release: finds every manifest with the plugin\'s version, and --check agrees on the checkout', () => {
  const root = copy();
  assert.deepEqual(manifests(root).map((m) => m.file), ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json', 'package.json']);
  assert.equal(check(PLUGIN).disagree.length, 0, 'the plugin\'s own manifests agree');
});

test('release: writes the version in all manifests and the history row in the table\'s shape', () => {
  const root = copy();
  const from = versionOf(root, 'package.json');
  const [a, b] = from.split('.').map(Number);
  const next = `${a}.${b + 1}.0`;
  const before = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
  const r = release(next, 'Nova coisa | com barra', { root, why: 'Sessões de ontem', date: '2027-01-02', title: 'a new thing' });
  assert.equal(r.from, from);
  assert.deepEqual(r.changed, ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json', 'package.json', 'dev/SPEC.md']);
  for (const f of ['package.json', '.claude-plugin/plugin.json', '.codex-plugin/plugin.json']) assert.equal(versionOf(root, f), next, f);
  assert.equal(fs.readFileSync(path.join(root, 'package.json'), 'utf8'), before.replace(`"version": "${from}"`, `"version": "${next}"`), 'only the version changes');
  const spec = fs.readFileSync(path.join(PLUGIN, 'dev/SPEC.md'), 'utf8').trimEnd().split('\n');
  const lines = fs.readFileSync(path.join(root, 'dev/SPEC.md'), 'utf8').trimEnd().split('\n');
  assert.equal(lines.length, spec.length + 1);
  const row = lines[lines.findIndex((l) => l.includes(`| ${next} |`))];
  assert.equal(row, `| 2027-01-02 | ${next} | Nova coisa \\| com barra | Sessões de ontem |`);
  assert.equal(row.split(/(?<!\\)\|/).length, '| Data | Versão | Mudança | Motivo |'.split('|').length, 'as many columns as the table\'s header');
  assert.ok(spec.includes('| Data | Versão | Mudança | Motivo |'));
  assert.equal(r.title, `${next}: a new thing`);
  assert.ok(check(root).ok);
});

test('release: refuses an older version, a repeated row, and manifests that already disagree', () => {
  const root = copy();
  const from = versionOf(root, 'package.json');
  assert.throws(() => release(from, 'x', { root }), ReleaseError);
  assert.throws(() => release('1.2', 'x', { root }), /X\.Y\.Z/);
  assert.throws(() => release('99.0.0', '', { root }), /change/);
  write(root, 'package.json', JSON.stringify({ name: 'zero-friction', version: '0.0.1' }));
  assert.throws(() => release('99.0.0', 'x', { root }), (e) => e.code === 1 && /disagree.*package\.json 0\.0\.1/.test(e.message));
  const c = run('../dev/release.mjs', { args: ['--check', '--root', root] });
  assert.equal(c.code, 1, c.stdout + c.stderr);
  assert.match(c.stdout, /Out of agreement/);
});
