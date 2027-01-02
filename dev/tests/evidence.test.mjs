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
  assert.deepEqual(d.video, { enabled: true, maxSeconds: 120, format: 'mp4', width: 1280, height: 720, paceMs: 900, highlight: true, captions: true, cards: true, sheet: true, ring: { color: '#2563eb', width: 3, radius: 6, offset: 4, dim: 'rgba(15,23,42,.42)' } });
  assert.deepEqual(d.audio, { music: 'none', musicVolume: 0.5 });
  assert.deepEqual(evidenceSettings({ evidence: { audio: { narration: true, tts: 'auto', music: 'synth' } } }).audio, { music: 'synth', musicVolume: 0.5 });
  assert.equal(d.maxUploadMB, 10);
  const o = evidenceSettings({ evidence: { viewports: [800], themes: ['light', 'dark', 'neon'], imageFormat: 'gifx', video: { enabled: false }, attachTo: 'both' } });
  assert.deepEqual(o.viewports, [800]);
  assert.deepEqual(o.themes, ['light', 'dark']);
  assert.equal(o.imageFormat, 'png');
  assert.deepEqual(o.video, { enabled: false, maxSeconds: 120, format: 'mp4', width: 1280, height: 720, paceMs: 900, highlight: true, captions: true, cards: true, sheet: true, ring: { color: '#2563eb', width: 3, radius: 6, offset: 4, dim: 'rgba(15,23,42,.42)' } });
  assert.equal(evidenceSettings({ evidence: { video: { format: 'avi' } } }).video.format, 'mp4');
  assert.deepEqual(evidenceSettings({ evidence: { video: { ring: { color: 'var(--focus)' } } } }).video.ring, { color: 'var(--focus)', width: 3, radius: 6, offset: 4, dim: 'rgba(15,23,42,.42)' });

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
  assert.match(mp4.message, /apply --only ffmpeg/);
  const stale = checkRecorder(root, { findCore: () => cache, env, system: () => ({ bin: 'ffmpeg', stale: [{ from: 'evidence.ffmpeg', path: '/old/ffmpeg' }] }) });
  assert.equal(stale.code, 0); assert.equal(stale.systemFfmpeg, true);
  assert.match(stale.message, /evidence\.ffmpeg points to \/old\/ffmpeg, which no longer exists; using ffmpeg instead/);
  // Playwright 1.59+ records with its screencast, so the ffmpeg build is no longer required.
  fs.rmSync(path.join(cache, 'ffmpeg-1011'), { recursive: true });
  const old = checkRecorder(root, { findCore: () => cache, env, version: () => [1, 58, 0] });
  assert.equal(old.code, 1);
  const sc = checkRecorder(root, { findCore: () => cache, env, version: () => [1, 63, 0], system: () => false });
  assert.equal(sc.code, 0);
  assert.equal(sc.recorder, 'screencast');
  assert.match(sc.message, /AV1/);
  write(root, '.zero-friction/config.json', JSON.stringify({ evidence: { audio: { music: 'missing.mp3' } } }));
  const music = checkRecorder(root, { findCore: () => cache, env, version: () => [1, 63, 0], system: () => true });
  assert.match(music.message, /missing.mp3, which does not exist/);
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

test('video script: older step list, scenes, labels, reading time and errors', async () => {
  const { normalizeScript, stepLabel, beatFor, cardMs, readMs, validateSteps } = await import('../../scripts/lib/video-script.mjs');
  const { labelsFor } = await import('../../scripts/lib/evidence.mjs');
  const L = labelsFor('pt-BR');
  const old = normalizeScript([{ click: 'button[aria-label="Aumentar"]' }], { story: 'counter--default' });
  assert.equal(old.script.scenes.length, 1);
  assert.equal(old.script.scenes[0].story, 'counter--default');
  assert.match(normalizeScript([{ click: 'x' }]).error, /no target/);
  const s = normalizeScript({ title: 'DEV-1', scenes: [
    { title: 'Erro abaixo do campo', description: 'A mensagem saiu de cima', story: 'field--error', theme: 'dark', viewport: 375, steps: [{ fill: ['input', 'x'], label: 'Digita um valor inválido', say: 'ignorado' }, { press: 'Tab' }] },
    { url: 'http://localhost:4200/checkout', steps: [{ check: '#terms' }, { select: ['#plan', 'pro'] }] },
  ], outro: ['Ícone novo no botão'] });
  assert.equal(s.error, undefined);
  assert.equal(s.script.scenes[0].theme, 'dark');
  assert.equal(s.script.scenes[0].say, undefined);
  assert.equal(s.script.scenes[1].url, 'http://localhost:4200/checkout');
  assert.deepEqual(s.script.outro, ['Ícone novo no botão']);
  assert.equal(stepLabel(s.script.scenes[0].steps[0], L), 'Digita um valor inválido');
  assert.equal(stepLabel({ click: 'button[aria-label="Aumentar"]' }, L), 'clique em "Aumentar"');
  assert.equal(stepLabel({ check: '#terms' }, L), 'marca #terms');
  assert.equal(readMs('ok'), 2000);
  assert.equal(readMs('x'.repeat(500)), 8000);
  assert.equal(readMs('Sai do campo: o erro aparece embaixo'), 1200 + 36 * 65);
  assert.equal(beatFor(900, ''), 900);
  assert.equal(beatFor(900, 'Sai do campo: o erro aparece embaixo'), readMs('Sai do campo: o erro aparece embaixo'));
  assert.ok(cardMs('a', '') >= 2600 && cardMs('a', 'b'.repeat(400), ['c']) === 8600);
  assert.match(normalizeScript({ scenes: [{ story: 'a', steps: [{ fill: 'x' }] }] }).error, /fill takes/);
  assert.match(normalizeScript({ scenes: [{ story: 'a', theme: 'neon', steps: [{ click: 'x' }] }] }).error, /theme/);
  assert.match(validateSteps([{ click: 'x', hover: 'y' }]), /use one of/);
  assert.equal(validateSteps([{ click: 'x', label: 'l', say: 's' }]), null);
  assert.deepEqual(normalizeScript({ ring: { color: 'var(--f)' }, scenes: [{ story: 'a', steps: [{ click: 'x' }] }] }).script.ring, { color: 'var(--f)' });
});
test('video ffmpeg arguments: join, texts laid at fixed places on the timeline, music, conversion, shrinking', async () => {
  const v = await import('../../scripts/lib/video-script.mjs');
  const c = v.composeArgs(['a.webm', { file: 'b.webm', startMs: 640, durMs: 4200 }], 'out.mp4', { width: 1280, height: 720, band: 96, overlays: [{ file: 'cap.png', x: 0, y: 624, from: 1000, to: 3500 }, { file: 'card.png', x: 0, y: 0, from: 0, to: 2000 }] });
  assert.deepEqual(c.filter((x, i) => c[i - 1] === '-i'), ['a.webm', 'b.webm', 'cap.png', 'card.png']);
  assert.deepEqual(c.slice(3, 9), ['-ss', '0.640', '-t', '4.200', '-i', 'b.webm']);
  const g = c[c.indexOf('-filter_complex') + 1];
  assert.match(g, /scale=1280:624/);
  assert.match(g, /concat=n=2:v=1:a=0\[c\]/);
  assert.match(g, /pad=1280:720:0:0/);
  assert.match(g, /\[2:v\]format=rgba,fade=t=in:st=0:d=0\.200:alpha=1,fade=t=out:st=2\.300:d=0\.200:alpha=1,setpts=PTS-STARTPTS\+1\.000\/TB\[t0\]/);
  assert.match(g, /\[s0\]\[t0\]overlay=0:624:eof_action=pass:enable='between\(t,1\.000,3\.500\)'\[s1\]/);
  assert.match(g, /\[s1\]\[t1\]overlay=0:0:eof_action=pass:enable='between\(t,0\.000,2\.000\)'\[s2\]/);
  assert.match(g, /\[1:v\].*fade=t=in:st=0:d=0\.300:color=0xf1f5f9,fade=t=out:st=3\.900:d=0\.300:color=0xf1f5f9\[v1\]/, 'scenes dip through the background, not cut');
  assert.ok(c.join(' ').includes('-loop 1 -framerate 25 -t 2.500 -i cap.png'), 'each text is a still looped for as long as it stays up');
  assert.doesNotMatch(v.composeArgs(['a'], 'o', { fadeMs: 0, textFadeMs: 0 }).join(' '), /fade=/);
  const held = v.composeArgs(['a'], 'o', { overlays: [{ file: 'end.png', from: 1000, to: 4100, hold: true }] });
  const hg = held[held.indexOf('-filter_complex') + 1];
  assert.doesNotMatch(hg, /fade=t=out:st=\d+\.\d+:d=0\.200:alpha=1/, 'the last text does not fade out over the page');
  assert.match(hg, /eof_action=repeat/);
  assert.equal(c[c.indexOf('-map') + 1], '[s2]');
  assert.doesNotMatch(v.composeArgs(['a'], 'o')[v.composeArgs(['a'], 'o').indexOf('-filter_complex') + 1], /pad=1280:720:0:0/);
  assert.deepEqual(v.placeOnTimeline([{ clip: 0, from: 100, to: 900, text: 'a' }, { clip: 1, from: 50, to: 2050, text: 'b' }, { clip: 5, from: 0, to: 1 }], [3000, 2000]),
    [{ clip: 0, from: 100, to: 900, text: 'a' }, { clip: 1, from: 3050, to: 5050, text: 'b' }]);
  const m = v.mixArgs({ video: 'j.mp4', out: 'o.mp4', seconds: 10, music: 'm.wav', musicVolume: 0.2 });
  assert.match(m[m.indexOf('-filter_complex') + 1], /loudnorm=I=-16.*volume=0.2/);
  assert.ok(m.includes('-stream_loop') && m.includes('aac'));
  assert.equal(v.mixArgs({ video: 'j', out: 'o', seconds: 3 }), null);
  assert.ok(v.mixArgs({ video: 'j', out: 'o.webm', seconds: 3, music: 'm', format: 'webm' }).includes('libopus'));
  assert.ok(v.convertArgs('i', 'o.gif', 'gif').join(' ').includes('palettegen'));
  assert.ok(v.shrinkArgs('i', 'o', 2).includes('36'));
  assert.match(v.synthMusicArgs(12, 'm.wav').join(' '), /aevalsrc=.*d=12/);
  assert.match(v.captionHtml('a <b>', { width: 1280, band: 96 }), /width:1280px;height:96px.*a &lt;b&gt;/s);
  assert.match(v.cardHtml({ title: 'T', text: 'x', items: ['i1'] }), /<h1>T<\/h1><p>x<\/p><ul><li>i1<\/li><\/ul>/);
});
test('ffmpeg for real: captions and a card laid over joined clips at their times, then music under it', { skip: !(await import('../../scripts/evidence/audio.mjs')).hasFfmpeg() && 'ffmpeg is not installed' }, async () => {
  const { ffmpeg, duration, musicFor, addSound } = await import('../../scripts/evidence/audio.mjs');
  const { composeArgs } = await import('../../scripts/lib/video-script.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-snd-'));
  const clip = (n, c, d = 2) => { const f = path.join(dir, n); assert.ok(ffmpeg(['-y', '-f', 'lavfi', '-i', `color=c=${c}:s=400x300:d=${d}`, '-pix_fmt', 'yuv420p', f]).ok); return f; };
  const a = clip('a.mp4', 'white'); const b = clip('b.mp4', 'gray', 4); // b has a 2 s tail after its last step
  const png = (n, c, s) => { const f = path.join(dir, n); assert.ok(ffmpeg(['-y', '-f', 'lavfi', '-i', `color=c=${c}:s=${s}`, '-frames:v', '1', f]).ok); return f; };
  const cap = png('cap.png', 'red', '640x48'); const card = png('card.png', 'blue', '640x360');
  const joined = path.join(dir, 'j.mp4');
  const r = ffmpeg(composeArgs([a, { file: b, startMs: 500, durMs: 1500 }], joined, { width: 640, height: 360, band: 48, overlays: [{ file: card, x: 0, y: 0, from: 0, to: 1000 }, { file: cap, x: 0, y: 312, from: 1500, to: 3000 }] }));
  assert.equal(r.error, '');
  assert.ok(Math.abs(duration(joined) - 3.5) < 0.3, 'the tail after durMs is cut (2 s + 1.5 s)');
  const px = (t, y) => { const o = spawnSync(process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg', ['-v', 'error', '-ss', String(t), '-i', joined, '-frames:v', '1', '-vf', `crop=2:2:320:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { encoding: 'buffer' }).stdout; return [...o].slice(0, 3); };
  assert.ok(px(0.5, 180)[2] > 150 && px(0.5, 180)[0] < 80, 'the card covers the frame at 0.5 s');
  assert.ok(px(1.2, 180)[0] > 200, 'the white scene shows after the card');
  assert.ok(px(2.0, 330)[0] > 150 && px(2.0, 330)[2] < 80, 'the caption sits in the band at 2 s');
  assert.ok(px(1.2, 330)[0] < 60, 'the band is dark when no caption is up');
  assert.ok(px(2.02, 180)[0] > px(2.6, 180)[0] + 40, 'the second scene fades in from the background, not a hard cut');
  const audio = { music: 'synth', musicVolume: 0.12 };
  const m = musicFor(audio, 3.5, dir, dir);
  assert.ok(m.file && fs.existsSync(m.file));
  const out = path.join(dir, 'o.mp4');
  assert.equal(addSound({ video: joined, out, seconds: 3.5, music: m.file, audio, format: 'mp4' }).error, undefined);
  const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout;
  if (probe) { assert.match(probe, /h264/); assert.match(probe, /aac/); }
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
  assert.match(plan({ config: jiraCfg, settings, targets: ['tracker'], key: 'DEV-1', files, env: {} })[0].reason, /no tracker token/);
  // Jira through the Atlassian MCP without a token: the agent sends the note, and the files when the server can upload.
  const viaMcp = plan({ config: { tracker: { ...jiraCfg.tracker, connection: 'mcp:atlassian' } }, settings, targets: ['tracker'], key: 'DEV-1', files, env: {} })[0];
  assert.equal(viaMcp.method, 'jira-mcp'); assert.equal(viaMcp.tools.upload, 'uploadAttachmentToJiraIssue');
  // Bitbucket PR: a comment over REST, pointing to the issue when the files go there; no token -> the MCP.
  const bbCfg = { tracker: { kind: 'jira', url: 'https://acme.atlassian.net', connection: 'mcp:atlassian' }, gitHost: { kind: 'bitbucket', mode: 'pr', connection: 'rest' } };
  const both = plan({ config: bbCfg, settings, targets: ['tracker', 'pr'], key: 'DEV-1', pr: 'https://bitbucket.org/acme/ui/pull-requests/42', files, env: { ZF_GIT_HOST_TOKEN: 't', ZF_API_USER: 'u@x', ZF_TRACKER_TOKEN: 't' } });
  assert.deepEqual(both.map((x) => x.method), ['jira-rest', 'bitbucket-rest']);
  assert.equal(both[1].pr, '42'); assert.equal(both[1].linkTracker, true); assert.deepEqual(both[1].files, []);
  const prOnly = plan({ config: bbCfg, settings, targets: ['pr'], pr: '7', files, env: {} })[0];
  assert.equal(prOnly.method, 'bitbucket-mcp'); assert.equal(prOnly.files.length, files.length); assert.match(prOnly.reason, /no attachments on PR comments/);
  const { bitbucketSend } = await import('../../scripts/evidence/attach.mjs');
  const bbCalls = [];
  const bbFetch = async (url, init) => { bbCalls.push({ url, init }); return { ok: true, status: 201, text: async () => JSON.stringify({ id: 9, links: { html: { href: 'https://bitbucket.org/acme/ui/pull-requests/42#comment-9' } } }) }; };
  const sent = await bitbucketSend(both[1], '## Evidências', { key: 'DEV-1', env: { ZF_GIT_HOST_TOKEN: 't', ZF_API_USER: 'u@x' }, fetchImpl: bbFetch, where: { workspace: 'acme', repo: 'ui' } });
  assert.equal(sent.ok, true);
  assert.equal(bbCalls[0].url, 'https://api.bitbucket.org/2.0/repositories/acme/ui/pullrequests/42/comments');
  assert.match(JSON.parse(bbCalls[0].init.body).content.raw, /Files: attached to DEV-1\./);
  assert.equal(bbCalls[0].init.headers.Authorization, `Basic ${Buffer.from('u@x:t').toString('base64')}`);
  const j = plan({ config: jiraCfg, settings, targets: ['tracker'], key: 'DEV-1', files, env: { ZF_TRACKER_TOKEN: 't', ZF_API_USER: 'u@x' } })[0];
  assert.equal(j.method, 'jira-rest');
  assert.equal(j.site, 'https://acme.atlassian.net');
  assert.match(plan({ config: { tracker: { kind: 'jira' } }, settings, targets: ['tracker'], key: 'DEV-1', files, env: { ZF_TRACKER_TOKEN: 't', ZF_API_USER: 'u' } })[0].reason, /tracker.url/);
  // The project file alone never sends the token outside Atlassian Cloud, nor over http: the person's own file names
  // a self-hosted Jira.
  const creds = { ZF_TRACKER_TOKEN: 't', ZF_API_USER: 'u@x' };
  const evil = plan({ config: { tracker: { kind: 'jira', url: 'https://jira.attacker.example' } }, settings, targets: ['tracker'], key: 'DEV-1', files, env: creds })[0];
  assert.equal(evil.method, 'manual'); assert.match(evil.reason, /not sent to https:\/\/jira\.attacker\.example/);
  assert.equal(plan({ config: { tracker: { kind: 'jira', url: 'http://acme.atlassian.net' } }, settings, targets: ['tracker'], key: 'DEV-1', files, env: creds })[0].method, 'manual');
  const mine = [{ name: 'user', values: { tracker: { url: 'https://jira.acme.dev' } } }];
  assert.equal(plan({ config: { tracker: { kind: 'jira', url: 'https://jira.acme.dev/' } }, settings, targets: ['tracker'], key: 'DEV-1', files, env: creds, layers: mine })[0].method, 'jira-rest');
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
  const refused = await jiraSend({ site: 'https://acme.atlassian.net', key: 'K-1', files: [small] }, 'n', {}, async () => ({ ok: false, status: 413 }));
  assert.match(refused.error, /413/);
  // Never over plain http, whatever the plan says.
  let called = false;
  const plain = await jiraSend({ site: 'http://acme.atlassian.net', key: 'K-1', files: [small] }, 'n', { ZF_API_USER: 'u', ZF_TRACKER_TOKEN: 't' }, async () => { called = true; return { ok: true }; });
  assert.equal(called, false); assert.match(plain.error, /https only/);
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

test('ring: in the project\'s focus style, placed through the page\'s zoom, gliding between targets', async () => {
  const { overlayScript, ringStyle } = await import('../../scripts/lib/video-script.mjs');
  assert.deepEqual(ringStyle({ color: 'var(--ui-focus-ring)', width: 2, radius: 4, offset: 2, dim: 'none' }), { color: 'var(--ui-focus-ring)', width: 2, radius: 4, offset: 2, dim: 'none' });
  assert.equal(ringStyle({ color: "red;}</style><script>'" }).color, 'red/stylescript', 'no way out of the style');
  assert.equal(ringStyle({ width: 'x', offset: 99 }).width, 3);
  assert.equal(ringStyle({ offset: 99 }).offset, 24);
  assert.equal(ringStyle({ offset: -2 }).offset, -2, 'a focus style drawn inside the target');
  const src = overlayScript({ color: 'var(--ui-focus-ring)', dim: 'none' });
  assert.match(src, /border:3px solid var\(--ui-focus-ring\)/);
  assert.match(src, /box-shadow:none/);
  const ringEl = { style: {}, classList: { add() {}, remove() {} }, offsetWidth: 0 };
  const doc = { body: { appendChild() {} }, documentElement: {}, createElement: () => ({ style: {}, setAttribute() {}, attachShadow: () => ({ innerHTML: '', querySelector: (q) => (q === '.ring' ? ringEl : { style: {} }) }) }), querySelector: () => null, addEventListener() {} };
  const win = {};
  new Function('window', 'document', 'getComputedStyle', src)(win, doc, () => ({ zoom: '2' }));
  win.__zfEvidence.ring({ x: 200, y: 100, width: 60, height: 20 });
  assert.deepEqual([ringEl.style.left, ringEl.style.top, ringEl.style.width, ringEl.style.height, ringEl.style.opacity], ['96px', '46px', '38px', '18px', '1'], 'page coordinates divided by the zoom of 2, then the offset');
  win.__zfEvidence.ring(null);
  assert.equal(ringEl.style.opacity, '0', 'fades out instead of vanishing');
});

test('ffmpeg: found by env, config, ffmpeg-static or PATH; duration read without ffprobe; clips cut at the loaded page', async () => {
  const { findFfmpeg } = await import('../../scripts/evidence/audio.mjs');
  const { parseDuration } = await import('../../scripts/lib/video-script.mjs');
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
  // A configured path whose folder was deleted is reported, and the ffmpeg on PATH is used instead of failing.
  const { ffmpegSource, staleNotes, audioCheck } = await import('../../scripts/evidence/audio.mjs');
  const gone = 'C:/Users/v/.acme-design-evidence/node_modules/ffmpeg-static/ffmpeg.exe';
  const src = ffmpegSource({ env: {}, config: { evidence: { ffmpeg: gone } }, runs: only('ffmpeg'), root: '/nowhere', dirs: [] });
  assert.equal(src.bin, 'ffmpeg'); assert.equal(src.source, 'PATH');
  assert.deepEqual(src.stale, [{ from: 'evidence.ffmpeg', path: gone, layer: 'user' }]);
  assert.match(staleNotes(src)[0], /evidence\.ffmpeg points to .*acme-design-evidence.*no longer exists; using ffmpeg instead\. Fix, after the person's yes: config\.mjs unset evidence\.ffmpeg --user\./);
  const envStale = ffmpegSource({ env: { ZF_FFMPEG: '/gone/ffmpeg' }, runs: () => false, root: '/nowhere', dirs: [] });
  assert.equal(envStale.bin, null); assert.match(staleNotes(envStale)[0], /ZF_FFMPEG .* ignored\. Fix, after the person's yes: unset ZF_FFMPEG in the environment/);
  // Set in the project file: the fix names the project file and says the path belongs in the user file.
  const inProject = ffmpegSource({ env: {}, config: { evidence: { ffmpeg: gone } }, layers: [{ name: 'default', values: {} }, { name: 'user', values: {} }, { name: 'project', values: { evidence: { ffmpeg: gone } } }], runs: only('ffmpeg'), root: '/nowhere', dirs: [] });
  assert.match(staleNotes(inProject)[0], /unset evidence\.ffmpeg --project \(a path of one machine/);
  // A bare name that does not run is not stale; nothing is reported for PATH.
  assert.deepEqual(ffmpegSource({ env: { ZF_FFMPEG: 'ffmpeg7' }, runs: () => false, root: '/nowhere', dirs: [] }).stale, []);
  // Freshly installed by winget: found in WinGet\Links before a new shell puts it on PATH.
  const links = path.join(root, 'WinGet', 'Links');
  assert.equal(ffmpegSource({ env: {}, runs: only(path.join(links, 'ffmpeg.exe')), root: '/nowhere', dirs: [links] }).source, 'installer folder');
  const { ffmpegDirs } = await import('../../scripts/evidence/audio.mjs');
  assert.match(ffmpegDirs({ platform: 'win32', env: { LOCALAPPDATA: 'C:/L' }, home: 'C:/h' })[0], /WinGet[\\/]Links$/);
  // The checks warn about the stale path but do not fail for it, and say how to install when ffmpeg is missing.
  const warned = audioCheck({ audio: { music: 'none' } }, { ff: () => true, stale: () => ['evidence.ffmpeg points to x, which no longer exists'] });
  assert.equal(warned.code, 0); assert.match(warned.message, /no longer exists/);
  const noFf = audioCheck({ audio: { music: 'synth' } }, { ff: () => false, stale: () => [] });
  assert.equal(noFf.code, 1); assert.match(noFf.message, /addons\.mjs" apply --only ffmpeg/);
  assert.equal(parseDuration('no header'), 0);

});

test('evidence check: with video on, a visual change has a video or the reason it has none', async () => {
  const { checkEvidence } = await import('../../scripts/evidence/check.mjs');
  const dir = tmpDir('zf-ev-');
  for (const f of ['before--btn--375--light.png', 'after--btn--375--light.png', 'pair--btn--375--light.png', 'note.md']) fs.writeFileSync(path.join(dir, f), f);
  const on = evidenceSettings({ evidence: { viewports: [375] } });
  const what = (s, visual = true) => checkEvidence(dir, s, { visual }).items.map((i) => `${i.status} ${i.what}`);
  assert.deepEqual(what(on), ['missing no video, and no no-video.md saying why']);
  assert.deepEqual(what(on, false), [], 'not a visual change: no video owed');
  assert.deepEqual(what(evidenceSettings({ evidence: { viewports: [375], video: { enabled: false } } })), [], 'video off');
  fs.writeFileSync(path.join(dir, 'no-video.md'), '  \n');
  assert.equal(what(on).length, 1, 'an empty reason is no reason');
  fs.writeFileSync(path.join(dir, 'no-video.md'), 'Only the colour of the button changed; no flow.\n');
  assert.deepEqual(what(on), []);
  fs.rmSync(path.join(dir, 'no-video.md'));
  fs.writeFileSync(path.join(dir, 'video--btn.mp4'), 'v');
  fs.writeFileSync(path.join(dir, 'sheet--btn.png'), 's');
  assert.deepEqual(what(on), [], 'a video is there');
  const empty = tmpDir('zf-ev-');
  assert.deepEqual(checkEvidence(empty, on, { visual: true }).items.map((i) => i.what), ['no screenshots for a visual change', 'no video, and no no-video.md saying why']);
});

test('launchBrowser: after Playwright\'s own build, Chrome and Edge, the newest other build in Playwright\'s cache', async () => {
  const { cachedChromiums, launchBrowser } = await import('../../scripts/lib/evidence.mjs');
  const cache = tmpDir('zf-pw-cache-');
  write(cache, 'chromium_headless_shell-1260/.keep', '');                                  // the wanted one, not downloaded
  const shell = write(cache, 'chromium_headless_shell-1248/chrome-linux/headless_shell', '');
  const full = write(cache, 'chromium-1100/chrome-linux64/chrome', '');
  const mac = write(cache, 'chromium-1000/chrome-mac/Chromium.app/Contents/MacOS/Chromium', '');
  write(cache, 'ffmpeg-1011/ffmpeg-linux', '');
  assert.deepEqual(cachedChromiums(cache), [shell, full, mac]);
  assert.deepEqual(cachedChromiums(path.join(cache, 'none')), []);
  const tried = [];
  const pw = (ok) => ({ chromium: { launch: async (o) => { tried.push(o); if (ok(o)) return { browser: o }; throw new Error("Executable doesn't exist"); } } });
  const got = await launchBrowser(pw((o) => o.executablePath === full), { cache });
  assert.deepEqual(got, { browser: { executablePath: full } });
  assert.deepEqual(tried.map((o) => o.channel || o.executablePath || 'own'), ['own', 'chrome', 'msedge', shell, full]);
  assert.equal(await launchBrowser(pw(() => false), { cache }), null);
});
