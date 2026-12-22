import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { repo, write, run, git, tmp as tmpDir } from './helpers.mjs';
import { evidenceSettings, shotName, parseShot, pairShots, buildNote, visualFiles, readIndex } from '../../scripts/lib/evidence.mjs';
import { noteEntries, attachTargets } from '../../scripts/evidence/note.mjs';
import { validateSteps } from '../../scripts/evidence/record.mjs';
import { pairHtml } from '../../scripts/evidence/compose.mjs';

test('evidence settings: defaults, ui.viewports fallback, overrides and invalid values', () => {
  const d = evidenceSettings({ ui: { viewports: [320, 1440] } });
  assert.deepEqual(d.viewports, [320, 1440]);
  assert.deepEqual(d.themes, ['light']);
  assert.equal(d.beforeAfter, 'side-by-side');
  assert.deepEqual(d.video, { enabled: true, maxSeconds: 120, format: 'mp4', width: 1280, height: 720, paceMs: 900, highlight: true, captions: true, cards: true, sheet: true });
  assert.equal(d.audio.narration, false);
  assert.equal(d.audio.music, 'none');
  assert.equal(d.maxUploadMB, 10);
  const o = evidenceSettings({ evidence: { viewports: [800], themes: ['light', 'dark', 'neon'], imageFormat: 'gifx', video: { enabled: false }, attachTo: 'both' } });
  assert.deepEqual(o.viewports, [800]);
  assert.deepEqual(o.themes, ['light', 'dark']);
  assert.equal(o.imageFormat, 'png');
  assert.deepEqual(o.video, { enabled: false, maxSeconds: 120, format: 'mp4', width: 1280, height: 720, paceMs: 900, highlight: true, captions: true, cards: true, sheet: true });
  assert.equal(evidenceSettings({ evidence: { video: { format: 'avi' } } }).video.format, 'mp4');
  assert.equal(evidenceSettings({ languages: { specs: 'pt-BR' } }).audio.lang, 'pt-BR');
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
  assert.match(mp4.message, /ffmpeg is not found .*: scenes stay separate/);
  // Playwright 1.59+ records with its screencast, so the ffmpeg build is no longer required.
  fs.rmSync(path.join(cache, 'ffmpeg-1011'), { recursive: true });
  const old = checkRecorder(root, { findCore: () => cache, env, version: () => [1, 58, 0] });
  assert.equal(old.code, 1);
  const sc = checkRecorder(root, { findCore: () => cache, env, version: () => [1, 63, 0], system: () => false });
  assert.equal(sc.code, 0);
  assert.equal(sc.recorder, 'screencast');
  assert.match(sc.message, /AV1/);
  write(root, '.zero-friction/config.json', JSON.stringify({ evidence: { audio: { narration: true } } }));
  const quiet = checkRecorder(root, { findCore: () => cache, env, version: () => [1, 63, 0], system: () => true, sound: (st) => ({ code: 1, narration: st.audio.narration, engine: null, message: 'no engine' }) });
  assert.match(quiet.message, /no engine/);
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

test('video script: older step list, scenes, labels, narration text and errors', async () => {
  const { normalizeScript, stepLabel, sayFor, sayForScene, beatFor, cardMs, validateSteps } = await import('../../scripts/lib/video-script.mjs');
  const { labelsFor } = await import('../../scripts/lib/evidence.mjs');
  const L = labelsFor('pt-BR');
  const old = normalizeScript([{ click: 'button[aria-label="Aumentar"]' }], { story: 'counter--default' });
  assert.equal(old.script.scenes.length, 1);
  assert.equal(old.script.scenes[0].story, 'counter--default');
  assert.match(normalizeScript([{ click: 'x' }]).error, /no target/);
  const s = normalizeScript({ title: 'DEV-1', scenes: [
    { title: 'Erro abaixo do campo', description: 'A mensagem saiu de cima', story: 'field--error', theme: 'dark', viewport: 375, steps: [{ fill: ['input', 'x'], label: 'Digita um valor inválido', say: 'Um valor inválido mostra o erro.' }, { press: 'Tab' }] },
    { url: 'http://localhost:4200/checkout', steps: [{ check: '#terms' }, { select: ['#plan', 'pro'] }] },
  ], outro: ['Ícone novo no botão'] });
  assert.equal(s.error, undefined);
  assert.equal(s.script.scenes[0].theme, 'dark');
  assert.equal(s.script.scenes[1].url, 'http://localhost:4200/checkout');
  assert.deepEqual(s.script.outro, ['Ícone novo no botão']);
  assert.equal(stepLabel(s.script.scenes[0].steps[0], L), 'Digita um valor inválido');
  assert.equal(stepLabel({ click: 'button[aria-label="Aumentar"]' }, L), 'clique em "Aumentar"');
  assert.equal(stepLabel({ check: '#terms' }, L), 'marca #terms');
  assert.equal(sayFor(s.script.scenes[0].steps[0], L), 'Um valor inválido mostra o erro.');
  assert.equal(sayFor({ press: 'Tab' }, L), 'tecla Tab');
  assert.equal(sayForScene(s.script.scenes[0]), 'Erro abaixo do campo. A mensagem saiu de cima');
  assert.equal(beatFor(900, 0), 900);
  assert.equal(beatFor(900, 2.4), 2650);
  assert.ok(cardMs('a', '') >= 1500 && cardMs('a b c d e f g h i j k l m n o p', 'q r s t') <= 4000);
  assert.equal(cardMs('a', '', 5), 5300);
  assert.match(normalizeScript({ scenes: [{ story: 'a', steps: [{ fill: 'x' }] }] }).error, /fill takes/);
  assert.match(normalizeScript({ scenes: [{ story: 'a', theme: 'neon', steps: [{ click: 'x' }] }] }).error, /theme/);
  assert.match(validateSteps([{ click: 'x', hover: 'y' }]), /use one of/);
  assert.equal(validateSteps([{ click: 'x', label: 'l', say: 's' }]), null);
});

test('video ffmpeg arguments: join, narration placed on the timeline, music under it, conversion, shrinking', async () => {
  const v = await import('../../scripts/lib/video-script.mjs');
  const c = v.concatArgs(['a.webm', 'b.webm'], 'out.mp4', { width: 1280, height: 720 });
  assert.deepEqual(c.filter((x, i) => c[i - 1] === '-i'), ['a.webm', 'b.webm']);
  assert.match(c[c.indexOf('-filter_complex') + 1], /concat=n=2:v=1:a=0/);
  assert.deepEqual(v.placeNarration([{ clip: 0, at: 100, file: 'a.wav' }, { clip: 1, at: 50, file: 'b.wav' }, { clip: 1, at: 9 }], [3000, 2000]), [{ file: 'a.wav', at: 100 }, { file: 'b.wav', at: 3050 }]);
  const both = v.mixArgs({ video: 'j.mp4', out: 'o.mp4', seconds: 10, narration: [{ file: 'a.wav', at: 100 }], music: 'm.wav', musicVolume: 0.2 });
  const f = both[both.indexOf('-filter_complex') + 1];
  assert.match(f, /adelay=100\|100/);
  assert.match(f, /sidechaincompress/);
  assert.match(f, /volume=0.2/);
  assert.ok(both.includes('-stream_loop'));
  assert.ok(both.includes('aac'));
  assert.equal(v.mixArgs({ video: 'j', out: 'o', seconds: 3 }), null);
  assert.ok(v.mixArgs({ video: 'j', out: 'o.webm', seconds: 3, music: 'm', format: 'webm' }).includes('libopus'));
  assert.ok(v.convertArgs('i', 'o.gif', 'gif').join(' ').includes('palettegen'));
  assert.ok(v.shrinkArgs('i', 'o', 2).includes('36'));
  assert.match(v.synthMusicArgs(12, 'm.wav').join(' '), /aevalsrc=.*d=12/);
});

test('text to speech: engine per OS, a custom command without a shell, nothing found', async () => {
  const { ttsCommand, splitCommand } = await import('../../scripts/lib/video-script.mjs');
  const all = () => true;
  assert.equal(ttsCommand({ platform: 'darwin', has: all, text: 'Oi', out: '/t/a.wav' }).out, '/t/a.aiff');
  const w = ttsCommand({ platform: 'win32', has: all, text: "it's", out: 'C:/t/a.wav', lang: 'pt-BR' });
  assert.equal(w.engine, 'sapi');
  assert.match(w.args.at(-1), /Speak\('it''s'\)/);
  assert.match(w.args.at(-1), /pt\*/);
  const e = ttsCommand({ platform: 'linux', has: (c) => c === 'espeak-ng', text: 'Oi', out: 'a.wav', lang: 'pt-BR' });
  assert.deepEqual([e.cmd, ...e.args], ['espeak-ng', '-v', 'pt-br', '-w', 'a.wav', 'Oi']);
  assert.equal(ttsCommand({ platform: 'linux', has: all, text: 'x', out: 'a.wav', piperModel: 'v.onnx' }).stdin, 'x');
  assert.equal(ttsCommand({ platform: 'linux', has: () => false, text: 'x', out: 'a.wav' }), null);
  const c = ttsCommand({ setting: 'mytts --text {text} --out "{out}" --lang {lang}', text: 'a; rm -rf /', out: 'o.wav', lang: 'pt' });
  assert.deepEqual([c.cmd, ...c.args], ['mytts', '--text', 'a; rm -rf /', '--out', 'o.wav', '--lang', 'pt']);
  assert.equal(ttsCommand({ setting: 'none', has: all, text: 'x', out: 'o' }), null);
  assert.deepEqual(splitCommand(`a "b c" 'd e' f`), ['a', 'b c', 'd e', 'f']);
});

test('sound with ffmpeg: generated track and narration mixed onto a video', { skip: !(await import('../../scripts/evidence/audio.mjs')).hasFfmpeg() && 'ffmpeg is not installed' }, async () => {
  const { ffmpeg, duration, musicFor, addSound } = await import('../../scripts/evidence/audio.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-snd-'));
  const video = path.join(dir, 'v.mp4');
  assert.ok(ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=white:s=320x240:d=4', '-pix_fmt', 'yuv420p', video]).ok);
  const voice = path.join(dir, 'n.wav');
  assert.ok(ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=f=440:d=1', voice]).ok);
  const audio = { music: 'synth', musicVolume: 0.12 };
  const m = musicFor(audio, 4, dir, dir);
  assert.ok(m.file && fs.existsSync(m.file));
  const out = path.join(dir, 'o.mp4');
  const r = addSound({ video, out, seconds: 4, narration: [{ file: voice, at: 1000 }], music: m.file, audio, format: 'mp4' });
  assert.equal(r.error, undefined);
  assert.ok(Math.abs(duration(out) - 4) < 0.3);
  const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout;
  assert.match(probe, /h264/);
  assert.match(probe, /aac/);
  assert.match(musicFor({ music: 'nope.mp3' }, 4, dir, dir).error, /does not exist/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('attach: plan per tracker and host, gh version, sizes, Jira upload over REST, records once', async () => {
  const { plan, githubRef, atLeast, adfFromText, fitFiles, jiraSend } = await import('../../scripts/evidence/attach.mjs');
  assert.deepEqual(githubRef('https://github.com/o/r/issues/12'), { repo: 'o/r', number: '12' });
  assert.deepEqual(githubRef('o/r#7'), { repo: 'o/r', number: '7' });
  assert.deepEqual(githubRef('#3'), { repo: '', number: '3' });
  assert.ok(atLeast([2, 99, 0], [2, 99, 0]) && !atLeast([2, 89, 0], [2, 99, 0]) && !atLeast(null, [2, 99, 0]));
  const settings = { attachTo: 'both' };
  const files = ['/e/after.png', '/e/video--x.mp4', '/e/notes.txt'];
  const gh = plan({ config: { tracker: { kind: 'github' }, gitHost: { kind: 'github', mode: 'pr' } }, settings, targets: ['tracker', 'pr'], key: 'o/r#5', pr: '9', files, gh: [2, 99, 1] });
  assert.deepEqual(gh[0].command, ['issue', 'comment', '5', '-R', 'o/r']);
  assert.deepEqual(gh[0].files, ['/e/after.png', '/e/video--x.mp4']);
  assert.deepEqual(gh[0].skipped, ['/e/notes.txt']);
  assert.deepEqual(gh[1].command, ['pr', 'comment', '9']);
  const oldGh = plan({ config: { tracker: { kind: 'github' } }, settings, targets: ['tracker'], key: '5', files, gh: [2, 89, 0] });
  assert.equal(oldGh[0].method, 'manual');
  assert.match(oldGh[0].reason, /2\.99/);
  const jiraCfg = { tracker: { kind: 'jira', url: 'https://acme.atlassian.net/' } };
  assert.equal(plan({ config: jiraCfg, settings, targets: ['tracker'], key: 'DEV-1', files, env: {} })[0].method, 'manual');
  assert.match(plan({ config: jiraCfg, settings, targets: ['tracker'], key: 'DEV-1', files, env: {} })[0].reason, /cannot upload/);
  const j = plan({ config: jiraCfg, settings, targets: ['tracker'], key: 'DEV-1', files, env: { ZF_TRACKER_TOKEN: 't', ZF_API_USER: 'u@x' } })[0];
  assert.equal(j.method, 'jira-rest');
  assert.equal(j.site, 'https://acme.atlassian.net');
  assert.match(plan({ config: { tracker: { kind: 'jira' } }, settings, targets: ['tracker'], key: 'DEV-1', files, env: { ZF_TRACKER_TOKEN: 't', ZF_API_USER: 'u' } })[0].reason, /tracker.url/);
  assert.equal(plan({ config: { gitHost: { kind: 'gitlab' } }, settings, targets: ['pr'], files })[0].method, 'manual');
  assert.deepEqual(adfFromText('## T\n\nl1\nl2').content[1].content.map((n) => n.type), ['text', 'hardBreak', 'text']);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-att-'));
  const big = path.join(dir, 'big.png'); fs.writeFileSync(big, Buffer.alloc(2 * 1024 * 1024));
  const small = path.join(dir, 'small.png'); fs.writeFileSync(small, 'x');
  const fit = fitFiles([small, big], 1, dir, { ff: () => false });
  assert.deepEqual(fit.files, [small]);
  assert.deepEqual(fit.left, ['big.png']);

  const calls = [];
  const fake = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200 }; };
  const r = await jiraSend({ site: 'https://acme.atlassian.net', key: 'DEV-1', files: [small] }, '## Evidências\n\n- x', { ZF_API_USER: 'u@x', ZF_TRACKER_TOKEN: 'tok' }, fake);
  assert.equal(r.ok, true);
  assert.equal(calls[0].url, 'https://acme.atlassian.net/rest/api/3/issue/DEV-1/attachments');
  assert.equal(calls[0].opts.headers['X-Atlassian-Token'], 'no-check');
  assert.equal(calls[0].opts.headers.Authorization, `Basic ${Buffer.from('u@x:tok').toString('base64')}`);
  assert.ok(calls[0].opts.body instanceof FormData);
  assert.equal(calls[1].url, 'https://acme.atlassian.net/rest/api/3/issue/DEV-1/comment');
  assert.equal(JSON.parse(calls[1].opts.body).body.type, 'doc');
  const refused = await jiraSend({ site: 's', key: 'K-1', files: [small] }, 'n', {}, async () => ({ ok: false, status: 413 }));
  assert.match(refused.error, /413/);
  fs.rmSync(dir, { recursive: true, force: true });

  const root = repo({ tracker: { kind: 'jira', url: 'https://acme.atlassian.net' }, gitHost: { kind: 'github', mode: 'pr', connection: 'gh' }, languages: { specs: 'pt-BR' } });
  const shot = write(root, 'tmp/after--btn--375--light.png', 'png');
  run('evidence/collect.mjs', { args: ['DLV-2', shot, '--note', 'depois'], cwd: root });
  const dry = run('evidence/attach.mjs', { args: ['--id', 'DLV-2', '--key', 'DEV-9', '--dry-run', '--json'], cwd: root, env: { ZF_TRACKER_TOKEN: '', ZF_API_USER: '' } });
  assert.equal(dry.code, 0);
  const out = JSON.parse(dry.stdout);
  assert.equal(out.steps[0].target, 'tracker');
  assert.equal(out.steps[0].method, 'manual');
  assert.deepEqual(out.steps[0].files, ['.zero-friction/deliveries/DLV-2/evidence/after--btn--375--light.png']);
  const withToken = run('evidence/attach.mjs', { args: ['--id', 'DLV-2', '--key', 'DEV-9', '--dry-run', '--json'], cwd: root, env: { ZF_TRACKER_TOKEN: 'S3CR3T-value', ZF_API_USER: 'u@x' } });
  assert.equal(JSON.parse(withToken.stdout).steps[0].method, 'jira-rest');
  assert.ok(!withToken.stdout.includes('S3CR3T'));
  assert.equal(run('evidence/attach.mjs', { args: ['--id', 'NOPE', '--dry-run'], cwd: root }).code, 2);
});

test('note writes a review page with every image and video', async () => {
  const { reviewHtml } = await import('../../scripts/evidence/note.mjs');
  const html = reviewHtml('## Evidências: D1\n\nResumo.\n\n- Vídeo: fluxo (`video--fluxo.mp4`)\n- Depois: btn (`after--btn--375--light.png`)', [{ file: 'video--fluxo.mp4' }, { file: 'after--btn--375--light.png' }]);
  assert.match(html, /<video src="video--fluxo.mp4" controls/);
  assert.match(html, /<img src="after--btn--375--light.png"/);
  assert.match(html, /<h1>Evidências: D1<\/h1>/);
  assert.match(html, /Vídeo: fluxo/);
});

test('record: overlay script parses; bad scripts and a missing browser exit with their codes', async () => {
  const { overlayScript } = await import('../../scripts/lib/video-script.mjs');
  assert.doesNotThrow(() => new Function(overlayScript()));
  const root = repo({ ui: { storybookUrl: 'http://localhost:6006' } });
  write(root, 'bad.json', JSON.stringify({ scenes: [{ story: 'a', steps: [{ tap: 'x' }] }] }));
  const bad = run('evidence/record.mjs', { args: ['--id', 'D1', '--script', 'bad.json'], cwd: root });
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /use one of/);
  write(root, 'ok.json', JSON.stringify({ title: 'fluxo', scenes: [{ story: 'counter--default', steps: [{ click: 'button' }] }] }));
  const r = run('evidence/record.mjs', { args: ['--id', 'D1', '--script', 'ok.json'], cwd: root, env: { PLAYWRIGHT_BROWSERS_PATH: path.join(root, 'none') } });
  assert.equal(r.code, 3);
  assert.match(r.stderr, /iframe|story|by hand/);
  write(root, '.zero-friction/config.json', JSON.stringify({ evidence: { video: { enabled: false } } }));
  assert.equal(run('evidence/record.mjs', { args: ['--id', 'D1', '--script', 'ok.json'], cwd: root }).code, 4);
});

test('overlay installs once the page has a body, and again after the page drops it', async () => {
  const { overlayScript } = await import('../../scripts/lib/video-script.mjs');
  const listeners = [];
  const appended = [];
  const el = () => ({ style: {}, setAttribute(k) { this.attr = k; }, attachShadow() { return { innerHTML: '', querySelector: () => ({ style: {} }) }; } });
  const doc = { body: null, documentElement: null, createElement: el, addEventListener: (e, f) => listeners.push([e, f]),
    querySelector: (q) => (q === '[data-zf-evidence]' ? appended.find((n) => n.attr === 'data-zf-evidence') || null : null) };
  const win = {};
  const run = () => new Function('window', 'document', overlayScript())(win, doc);
  run(); // init script: no body yet
  assert.equal(win.__zfEvidence, undefined);
  assert.equal(listeners[0][0], 'DOMContentLoaded');
  const body = { appendChild: (n) => appended.push(n) };
  doc.body = body;
  listeners[0][1]();
  assert.equal(appended.length, 1);
  assert.equal(typeof win.__zfEvidence.caption, 'function');
  run(); // already on the page
  assert.equal(appended.length, 1);
  appended.length = 0; // a re-render removed it
  run();
  assert.equal(appended.length, 1);
});

test('ffmpeg: found by env, config, ffmpeg-static or PATH; duration read without ffprobe; clips cut at the loaded page', async () => {
  const { findFfmpeg } = await import('../../scripts/evidence/audio.mjs');
  const { parseDuration, concatArgs } = await import('../../scripts/lib/video-script.mjs');
  const only = (ok) => (b) => b === ok;
  assert.equal(findFfmpeg({ env: { ZF_FFMPEG: '/x/ffmpeg' }, runs: only('/x/ffmpeg'), root: '/nowhere' }), '/x/ffmpeg');
  assert.equal(findFfmpeg({ env: {}, config: { evidence: { ffmpeg: 'C:/ff/ffmpeg.exe' } }, runs: only('C:/ff/ffmpeg.exe'), root: '/nowhere' }), 'C:/ff/ffmpeg.exe');
  assert.equal(findFfmpeg({ env: { ZF_FFMPEG: '/broken' }, runs: only('ffmpeg'), root: '/nowhere' }), 'ffmpeg');
  assert.equal(findFfmpeg({ env: {}, runs: () => false, root: '/nowhere' }), null);
  const root = tmpDir('zf-ffs-');
  write(root, 'package.json', '{}');
  write(root, 'node_modules/ffmpeg-static/package.json', '{"name":"ffmpeg-static","main":"index.js"}');
  write(root, 'node_modules/ffmpeg-static/index.js', 'module.exports = "/static/ffmpeg";');
  assert.equal(findFfmpeg({ env: {}, root, runs: only('/static/ffmpeg') }), '/static/ffmpeg');
  assert.equal(parseDuration('Input #0\n  Duration: 00:00:31.48, start: 0.000000'), 31.48);
  assert.equal(parseDuration('no header'), 0);
  const c = concatArgs([{ file: 'a.webm', startMs: 640 }, 'b.webm']);
  assert.deepEqual(c.slice(0, 6), ['-y', '-ss', '0.640', '-i', 'a.webm', '-i']);
});
