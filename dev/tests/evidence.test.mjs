import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git } from './helpers.mjs';
import { evidenceSettings, shotName, parseShot, pairShots, buildNote, visualFiles, readIndex } from '../../scripts/lib/evidence.mjs';
import { noteEntries, attachTargets } from '../../scripts/evidence/note.mjs';
import { validateSteps } from '../../scripts/evidence/record.mjs';
import { pairHtml } from '../../scripts/evidence/compose.mjs';

test('evidence settings: defaults, ui.viewports fallback, overrides and invalid values', () => {
  const d = evidenceSettings({ ui: { viewports: [320, 1440] } });
  assert.deepEqual(d.viewports, [320, 1440]);
  assert.deepEqual(d.themes, ['light']);
  assert.equal(d.beforeAfter, 'side-by-side');
  assert.deepEqual(d.video, { enabled: true, maxSeconds: 30, format: 'webm' });
  const o = evidenceSettings({ evidence: { viewports: [800], themes: ['light', 'dark', 'neon'], imageFormat: 'gifx', video: { enabled: false }, attachTo: 'both' } });
  assert.deepEqual(o.viewports, [800]);
  assert.deepEqual(o.themes, ['light', 'dark']);
  assert.equal(o.imageFormat, 'png');
  assert.deepEqual(o.video, { enabled: false, maxSeconds: 30, format: 'webm' });
  assert.equal(o.attachTo, 'both');
  assert.deepEqual(evidenceSettings({}).viewports, [375, 1280]);
});

test('shot names pair before and after one to one', () => {
  const n = shotName('before', 'components-button--primary', 375, 'dark', 'jpeg');
  assert.equal(n, 'before--components-button--primary--375--dark.jpg');
  assert.deepEqual(parseShot(n), { label: 'before', target: 'components-button--primary', width: 375, theme: 'dark', ext: 'jpg' });
  const pairs = pairShots([n, shotName('after', 'components-button--primary', 375, 'dark', 'jpeg'), shotName('after', 'x', 1280, 'light', 'png'), 'index.md']);
  assert.equal(pairs.length, 2);
  assert.ok(pairs.find((p) => p.target === 'components-button--primary').before);
  assert.equal(pairs.find((p) => p.target === 'x').before, null);
  assert.match(pairHtml('/a.png', '/b.png', { before: 'Antes', after: 'Depois' }), /Antes.*Depois/s);
});

test('note: language labels, pairs replace singles, custom template, attach targets', () => {
  const entries = [
    { file: 'before--btn--375--light.png', note: '' }, { file: 'after--btn--375--light.png', note: 'borda nova' },
    { file: 'pair--btn--375--light.png', note: 'Antes | Depois', pair: true }, { file: 'video--btn.webm', note: 'fluxo' },
  ];
  const side = noteEntries(entries, { beforeAfter: 'side-by-side' });
  assert.deepEqual(side.map((e) => e.file), ['pair--btn--375--light.png', 'video--btn.webm']);
  assert.equal(noteEntries(entries, { beforeAfter: 'separate' }).length, 3);
  const text = buildNote({ id: 'ACME-9', summary: 'Borda do botão.', entries: side, lang: 'pt-BR' });
  assert.match(text, /^## Evidências: ACME-9\n\nBorda do botão\.\n\n- Antes \| Depois: btn · 375px · claro \(`pair--btn--375--light\.png`\)/);
  assert.match(text, /- Vídeo: btn — fluxo/);
  assert.match(buildNote({ id: 'X', entries: side, lang: 'en', template: '# {{id}}\n{{items}}' }), /^# X\n- Before \| After/);
  assert.deepEqual(attachTargets({ tracker: { kind: 'jira' }, gitHost: { kind: 'github', mode: 'pr' } }, { attachTo: 'both' }), ['tracker', 'pr']);
  assert.deepEqual(attachTargets({ tracker: { kind: 'none' }, gitHost: { kind: 'github', mode: 'pr' } }, { attachTo: 'tracker' }), ['pr'], 'no tracker falls back to the PR');
  assert.deepEqual(attachTargets({ tracker: { kind: 'none' }, gitHost: { kind: 'none', mode: 'branch-only' } }, { attachTo: 'tracker' }), []);
});

test('record steps are validated', () => {
  assert.equal(validateSteps([{ click: '#a' }, { fill: ['#b', 'x'] }, { wait: 100 }]), null);
  assert.match(validateSteps([{ tap: '#a' }]), /step 1/);
  assert.match(validateSteps([]), /non-empty/);
});

test('visual-changes lists changed files matching visualChangeGlobs; note.mjs writes note.md from the index', () => {
  const root = repo({ evidence: { visualChangeGlobs: ['**/*.css'] }, languages: { specs: 'pt-BR' } });
  git(root, 'checkout', '-q', '-b', 'work');
  write(root, 'src/a.ts', 'x'); write(root, 'src/a.css', 'a{}');
  let r = run('evidence/visual-changes.mjs', { args: ['--json'], cwd: root });
  assert.equal(r.code, 0); assert.deepEqual(r.json.files, ['src/a.css']);
  fs.rmSync(path.join(root, 'src/a.css'));
  assert.equal(run('evidence/visual-changes.mjs', { cwd: root }).code, 1);
  assert.deepEqual(visualFiles(['a.scss', 'b.ts'], { visualChangeGlobs: ['**/*.scss'] }), ['a.scss']);
  const shot = write(root, 'tmp/after--btn--375--light.png', 'png');
  run('evidence/collect.mjs', { args: ['DLV-1', shot, '--note', 'depois'], cwd: root });
  r = run('evidence/note.mjs', { args: ['--id', 'DLV-1', '--summary', 'Botão.', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.json.note, /Evidências: DLV-1/);
  assert.match(r.json.note, /Depois: btn · 375px · claro — depois/);
  assert.equal(r.json.kept, false);
  assert.ok(fs.existsSync(path.join(root, '.zero-friction/deliveries/DLV-1/evidence/note.md')));
  assert.equal(readIndex(path.join(root, '.zero-friction/deliveries/DLV-1/evidence')).length, 1);
});

test('check-recorder: cache path per OS, Playwright missing, ffmpeg build missing and present, video off', async () => {
  const { browsersPath, hasFfmpegBuild, checkRecorder, INSTALL } = await import('../../scripts/evidence/check-recorder.mjs');
  assert.equal(browsersPath({ env: {}, platform: 'linux', home: '/h' }), path.join('/h', '.cache', 'ms-playwright'));
  assert.equal(browsersPath({ env: {}, platform: 'darwin', home: '/h' }), path.join('/h', 'Library', 'Caches', 'ms-playwright'));
  assert.equal(browsersPath({ env: { LOCALAPPDATA: 'C:/L' }, platform: 'win32', home: '/h' }), path.join('C:/L', 'ms-playwright'));
  assert.equal(browsersPath({ env: { PLAYWRIGHT_BROWSERS_PATH: '0' }, coreDir: '/pc' }), path.join('/pc', '.local-browsers'));

  const root = repo({ ui: { storybookUrl: 'http://localhost:6006' } });
  assert.equal(checkRecorder(root, { findCore: () => null }).code, 3);
  const cache = path.join(root, '.pw');
  const env = { PLAYWRIGHT_BROWSERS_PATH: cache };
  const missing = checkRecorder(root, { findCore: () => cache, env });
  assert.equal(missing.code, 1);
  assert.equal(missing.install, INSTALL);
  assert.match(missing.message, /CI included/);
  write(cache, 'ffmpeg-1011/ffmpeg-linux', 'bin');
  assert.ok(hasFfmpegBuild(cache));
  assert.equal(checkRecorder(root, { findCore: () => cache, env }).code, 0);
  write(root, '.zero-friction/config.json', JSON.stringify({ ui: { storybookUrl: 'x' }, evidence: { video: { format: 'mp4' } } }));
  const mp4 = checkRecorder(root, { findCore: () => cache, env, system: () => false });
  assert.equal(mp4.code, 0);
  assert.match(mp4.message, /needs ffmpeg on PATH/);
  write(root, '.zero-friction/config.json', JSON.stringify({ evidence: { video: { enabled: false } } }));
  assert.equal(checkRecorder(root, { findCore: () => cache, env }).code, 4);
  assert.equal(run('evidence/check-recorder.mjs', { args: ['--json'], cwd: root }).code, 4);
});

test('check-browser: Playwright missing, no browser, ready; writes nothing', async () => {
  const { checkBrowser } = await import('../../scripts/ui/check-browser.mjs');
  assert.equal((await checkBrowser('/x', { load: async () => null })).code, 3);
  assert.equal((await checkBrowser('/x', { load: async () => ({}), launch: async () => null })).code, 5);
  let closed = false;
  const r = await checkBrowser('/x', { load: async () => ({}), launch: async () => ({ close: async () => { closed = true; } }) });
  assert.equal(r.code, 0); assert.ok(closed);
});
