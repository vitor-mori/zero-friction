import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { repo, write, run } from './helpers.mjs';
import { install, rendererStatus, TEMPLATE } from '../../scripts/commits/changelog-renderer.mjs';

// The template needs nx at run time; its pure helpers are loaded with a stub of nx's default renderer.
function loadTemplate() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-renderer-'));
  try {
    fs.mkdirSync(path.join(dir, 'node_modules', 'nx', 'release'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'nx', 'release', 'changelog-renderer.js'), 'class D { constructor(c) { this.config = c; } } module.exports = { default: D };\n');
    fs.writeFileSync(path.join(dir, 'node_modules', 'nx', 'package.json'), '{"name":"nx"}');
    fs.copyFileSync(TEMPLATE, path.join(dir, 'r.cjs'));
    return { mod: createRequire(path.join(dir, 'x.js'))('./r.cjs'), dir };
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
}

test('renderer: change lines become entries, breaking type marks them, plain commits stay', () => {
  const { mod, dir } = loadTemplate();
  try {
    const changes = [
      { type: 'feat', scope: 'acme-design', description: 'outline border', body: '- [improve] select uses the shared border\n- [breaking] kind is now variant\nnot a line', affectedProjects: ['ui'] },
      { type: 'fix', scope: 'ui', description: 'plain', body: '', affectedProjects: ['ui'] },
    ];
    const out = mod.expandChanges(changes, { changeLines: '- [{type}] {text}', breakingType: 'breaking' });
    assert.deepEqual(out.map((c) => [c.type, c.description, !!c.isBreaking]), [['improve', 'select uses the shared border', false], ['breaking', 'kind is now variant', true], ['fix', 'plain', false]]);
    const r = new mod({ changes, changelogRenderOptions: { changeLines: '* {type}: {text}' } });
    assert.deepEqual(r.config.changes.map((c) => c.type), ['feat', 'fix'], 'renderOptions override the line format');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('install copies the renderer and wires nx.json only when asked, never over another renderer', () => {
  const root = repo({});
  write(root, 'nx.json', JSON.stringify({ release: { changelog: { projectChangelogs: true } } }));
  const a = install(root, {});
  assert.ok(fs.existsSync(path.join(root, 'tools/release/changelog-renderer.cjs')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'nx.json'), 'utf8')).release.changelog.projectChangelogs, true, 'no --wire, nx.json untouched');
  assert.equal(a.snippet.release.changelog.projectChangelogs.renderer, '{workspaceRoot}/tools/release/changelog-renderer.cjs');
  install(root, { wire: true });
  const nx = JSON.parse(fs.readFileSync(path.join(root, 'nx.json'), 'utf8'));
  assert.equal(nx.release.changelog.projectChangelogs.renderer, '{workspaceRoot}/tools/release/changelog-renderer.cjs');
  assert.equal(nx.release.changelog.workspaceChangelog, undefined, 'workspace changelog stays off when only project changelogs are on');
  assert.deepEqual(rendererStatus(root).targets, [{ changelog: 'projectChangelogs', renderer: '{workspaceRoot}/tools/release/changelog-renderer.cjs', own: true, exists: true }]);
  const other = repo({});
  write(other, 'nx.json', JSON.stringify({ release: { changelog: { workspaceChangelog: { renderer: 'tools/mine.js' } } } }));
  assert.throws(() => install(other, { wire: true }), /already uses tools\/mine\.js/);
  write(other, 'tools/release/changelog-renderer.cjs', '// someone else\n');
  assert.throws(() => install(other, {}), /not the plugin's renderer/);
  const noRelease = repo({});
  write(noRelease, 'nx.json', '{}');
  const r = run('commits/changelog-renderer.mjs', { args: ['install', '--wire'], cwd: noRelease });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /no "release" section/);
});
