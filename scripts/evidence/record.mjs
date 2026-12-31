#!/usr/bin/env node
// Records the evidence video of a delivery: one video, one scene per story or page, with the steps the tests
// already check. Each scene opens with a card (its title and what changed); each step rings its target and dims
// the rest while its caption shows in a band at the bottom; a last card can list what else the delivery brings.
// Cards and captions are laid over the joined video by ffmpeg, so they keep the same font, size and place in
// every scene, and each stays up long enough to be read. No narration. Optional background music.
// Also saves a contact sheet: one frame per step with its caption, so a reviewer (or the agent) checks the
// whole flow at a glance. Everything goes into the delivery's evidence folder.
//
// Usage: record.mjs --id <delivery> (--script <script.json> | --steps <steps.json> (--story <id> | --url <url> | --playground <name>))
//                   [--base <story server url>] [--name <short name>] [--note "..."] [--json]
// script.json: { "title": "...", "scenes": [{ "title", "description", "story" | "url", "theme", "viewport",
//                "steps": [{ "click": "<selector>", "label": "...", "say": "..." }, ...],
//                "mocks": [{ "url": "<glob>", "files": ["reply-1.sse", ...] | "body": ..., "status", "contentType" }] }],
//                "outro": ["..."] }   (mocks answer the page's requests in order: a model's reply without a key)
// steps.json (one scene): [{ "click": "<selector>" }, { "fill": ["<selector>", "text"] }, { "press": "Enter" },
//                { "hover": "<selector>" }, { "check": "<selector>" }, { "select": ["<selector>", "value"] },
//                { "waitFor": "<selector>" }, { "wait": 500 }]
// Exit 2 bad usage or script; 3 Playwright or a browser is missing; 4 video is turned off in the config.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, evidenceDir } from '../lib/config.mjs';
import { evidenceSettings, labelsFor, slug, loadPlaywright, launchBrowser, contentClip, NO_ANIMATIONS_CSS } from '../lib/evidence.mjs';
import { STEP_KINDS, stepLabel, validateSteps, mockAnswer, MOCK_CORS, normalizeScript, beatFor, cardMs, overlayScript, placeOnTimeline, composeArgs, convertArgs, captionHtml, cardHtml, CAPTION_BAND, VIDEO_BAND } from '../lib/video-script.mjs';
import { storyUrls, resolveBase, resolvePage } from '../ui/capture.mjs';
import { currentPorts } from '../delivery/ports.mjs';
import { fillPorts } from '../lib/worktrees.mjs';
import { collect } from './collect.mjs';
import { hasFfmpeg, ffmpeg, ffmpegNotes, duration, musicFor, addSound } from './audio.mjs';

export { STEP_KINDS, stepLabel, validateSteps };

export function stripHtml(frames) {
  const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const cell = (f, i) => `<figure><figcaption>${i + 1}. ${esc(f.label)}</figcaption><img src="${pathToFileURL(f.file).href}"></figure>`;
  return `<!doctype html><html><head><style>body{margin:0;padding:16px;display:grid;grid-template-columns:repeat(${Math.min(frames.length, 3)},auto);gap:16px;background:#fff;font:600 15px system-ui,sans-serif;color:#222;width:max-content}figure{margin:0}figcaption{margin:0 0 6px;max-width:480px}img{display:block;max-width:480px;border:1px solid #ccc}</style></head><body>${frames.map(cell).join('')}</body></html>`;
}

const selectorOf = (s) => {
  const k = Object.keys(s).find((x) => STEP_KINDS.includes(x));
  if (['press', 'wait'].includes(k)) return null;
  return Array.isArray(s[k]) ? s[k][0] : s[k];
};

async function runStep(page, s) {
  if (s.click) await page.click(s.click);
  else if (s.fill) await page.fill(s.fill[0], String(s.fill[1] ?? ''));
  else if (s.press) await page.keyboard.press(s.press);
  else if (s.hover) await page.hover(s.hover);
  else if (s.check) await page.check(s.check);
  else if (s.select) await page.selectOption(s.select[0], String(s.select[1] ?? ''));
  else if (s.waitFor) await page.waitForSelector(s.waitFor);
  else if (s.wait) await page.waitForTimeout(Number(s.wait));
}

// The target's box, or null when it is not on screen (gone after the step, as when a click changes the view), so
// the ring never stays on an empty spot. isVisible does not wait, so a target that left costs no time.
// The box the ring goes round: the target itself, or, when the target is hidden or has no size (a design system's
// native input under a styled control, a visually hidden checkbox), the nearest visible element around it that a
// person sees as the control. Null when nothing of it is on screen.
const box = async (page, sel) => {
  if (!sel) return null;
  try {
    const loc = page.locator(sel).first();
    // A target that has left the page is answered at once: waiting for it kept the ring round an empty spot.
    if (!(await loc.count())) return null;
    if (await loc.isVisible()) return await loc.boundingBox({ timeout: 200 });
    const found = await loc.evaluate((el) => {
      const seen = (n) => { const r = n.getBoundingClientRect(); const st = getComputedStyle(n); return r.width >= 4 && r.height >= 4 && st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0; };
      const label = el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      let n = el.closest('label') || (label && seen(label) ? label : null) || el.parentElement;
      for (let k = 0; n && k < 4; k += 1, n = n.parentElement) if (n !== document.body && seen(n)) { document.querySelectorAll('[data-zf-target]').forEach((x) => x.removeAttribute('data-zf-target')); n.setAttribute('data-zf-target', ''); return true; }
      return false;
    }, null, { timeout: 200 }).catch(() => false);
    if (!found) return null;
    const near = page.locator('[data-zf-target]').first();
    const b = await near.boundingBox({ timeout: 200 });
    await near.evaluate((n) => n.removeAttribute('data-zf-target')).catch(() => {});
    return b;
  } catch { return null; }
};
const ov = (page, fn, ...a) => page.evaluate(([f, args]) => window.__zfEvidence?.[f]?.(...args), [fn, a]).catch(() => {});

// Answers the scene's requests that its mocks name (video-script.mjs validateMocks), each with the next of its bodies;
// a CORS preflight gets an empty 204. bodies: one list per mock.
export async function routeMocks(page, mocks = [], bodies = []) {
  for (const [i, m] of mocks.entries()) {
    let n = 0;
    await page.route(m.url, async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: MOCK_CORS });
      if (m.method && req.method() !== String(m.method).toUpperCase()) return route.fallback();
      const a = mockAnswer(m, bodies[i], n++);
      return route.fulfill({ status: a.status, contentType: a.contentType, headers: a.headers, body: a.body });
    });
  }
}

// The text each mock serves: its files read from the script's folder, or its body. Throws when a file is missing.
export function mockBodies(mocks = [], dir = '.') {
  return mocks.map((m) => (Array.isArray(m.files) && m.files.length ? m.files.map((f) => fs.readFileSync(path.resolve(dir, f), 'utf8')) : [m.body]));
}

// The area a scene uses: the union of the content box after load and after each step, so the video frames only
// that area (scaled up so a small component stays sharp). Null when nothing is measured.
async function sceneBox(browser, target, steps, viewport, theme, settings, mocks = [], bodies = []) {
  const ctx = await browser.newContext({ viewport, colorScheme: theme });
  try {
    const page = await ctx.newPage();
    await routeMocks(page, mocks, bodies);
    await page.goto(target, { waitUntil: 'networkidle', timeout: 30000 });
    if (settings.disableAnimations) await page.addStyleTag({ content: NO_ANIMATIONS_CSS });
    let r = await contentClip(page, 24);
    for (const s of steps) {
      await runStep(page, s);
      const c = await contentClip(page, 24);
      if (c && r) r = { x: Math.min(r.x, c.x), y: Math.min(r.y, c.y), width: Math.max(r.x + r.width, c.x + c.width) - Math.min(r.x, c.x), height: Math.max(r.y + r.height, c.y + c.height) - Math.min(r.y, c.y) };
      else r = r || c;
    }
    if (!r) return null;
    return { width: Math.min(viewport.width, Math.ceil(r.x + r.width)), height: Math.min(viewport.height, Math.ceil(r.y + r.height)) };
  } catch { return null; } finally { await ctx.close(); }
}

// Opens a page that records: Playwright's screencast (1.59+) when there is one, else recordVideo. Returns
// { page, context, stop() -> file | null, mode } ; mode 'frames' when nothing can record video.
async function openRecorder(browser, { size, theme, zoom, tmpDir, index, ring }) {
  const init = async (page) => {
    await page.addInitScript(overlayScript(ring));
    if (zoom > 1) await page.addInitScript((z) => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.zoom = String(z); }), zoom);
  };
  let context = await browser.newContext({ viewport: size, colorScheme: theme });
  let page = await context.newPage();
  await init(page);
  if (page.screencast?.start) {
    for (const ext of ['webm', 'mp4']) { // webm uses Playwright's ffmpeg build; mp4 is Chromium's own AV1 encoder
      const file = path.join(tmpDir, `clip-${index}.${ext}`);
      try {
        await page.screencast.start({ path: file, size });
        return { page, context, mode: 'screencast', startedAt: Date.now(), stop: async () => { await page.screencast.stop(); await context.close(); return fs.existsSync(file) ? file : null; } };
      } catch { /* try the next format, then recordVideo */ }
    }
  }
  await context.close();
  try {
    const dir = path.join(tmpDir, `rv-${index}`);
    context = await browser.newContext({ viewport: size, colorScheme: theme, recordVideo: { dir, size } });
    page = await context.newPage();
    const startedAt = Date.now(); // recordVideo starts with the page
    await init(page);
    return { page, context, mode: 'recordVideo', startedAt, stop: async () => { const v = page.video(); await context.close(); const f = v && await v.path().catch(() => null); return f && fs.existsSync(f) ? f : null; } };
  } catch (e) {
    if (!/ffmpeg/i.test(String(e.message))) throw e;
    if (context) await context.close().catch(() => {});
    context = await browser.newContext({ viewport: size, colorScheme: theme });
    page = await context.newPage();
    await init(page);
    return { page, context, mode: 'frames', stop: async () => { await context.close(); return null; } };
  }
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const usage = 'Usage: record.mjs --id <delivery> (--script <script.json> | --steps <steps.json> (--story <id> | --url <url> | --playground <name>)) [--base <url>] [--name <name>] [--note "..."] [--json]';
  if (typeof flags.id !== 'string' || (typeof flags.script !== 'string' && typeof flags.steps !== 'string')) { console.error(usage); process.exit(2); }
  const { root, config } = loadConfig();
  const settings = evidenceSettings(config);
  const V = settings.video;
  if (!V.enabled) { console.error('Video is turned off (evidence.video.enabled is false); take after screenshots instead.'); process.exit(4); }
  const L = labelsFor(config.languages?.specs);
  let input;
  try { input = JSON.parse(fs.readFileSync(path.resolve(flags.script || flags.steps), 'utf8')); } catch (e) { console.error(`Cannot read the script: ${e.message}`); process.exit(2); }
  const story = typeof flags.story === 'string' ? flags.story : undefined;
  const ports = currentPorts().ports;
  const url = typeof flags.url === 'string' || typeof flags.playground === 'string' ? resolvePage(flags, config, ports) : undefined;
  const { script, error } = normalizeScript(input, { story, url, name: typeof flags.name === 'string' ? flags.name : undefined });
  if (error) { console.error(error); process.exit(2); }
  let bodiesOf;
  try { bodiesOf = script.scenes.map((sc) => mockBodies(sc.mocks, path.dirname(path.resolve(flags.script || flags.steps)))); } catch (e) { console.error(`Cannot read a mock's file: ${e.message}`); process.exit(2); }
  if (script.ring) V.ring = { ...V.ring, ...script.ring }; // the script's ring wins over the config's
  const name = slug(typeof flags.name === 'string' ? flags.name : script.title || story || (url && new URL(url).pathname.split('/').filter(Boolean).pop()) || 'flow');
  const base = typeof flags.base === 'string' ? flags.base : resolveBase(config.ui?.storybookUrl, ports);
  const page = (u) => (u ? fillPorts(u, ports, 'app') : u);
  const targetOf = (sc) => (sc.story ? storyUrls(base, sc.story) : { iframe: page(sc.url), link: page(sc.url) });

  const pw = await loadPlaywright(root);
  if (!pw) { console.error(`Playwright is not installed. Record ${targetOf(script.scenes[0]).link} by hand, or install it with the person's yes.`); process.exit(3); }
  const browser = await launchBrowser(pw);
  if (!browser) { console.error(`No browser could start (Playwright's Chromium, Chrome or Edge). Record ${targetOf(script.scenes[0]).link} by hand.`); process.exit(3); }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-record-'));
  const notes = [...ffmpegNotes()];
  const ff = hasFfmpeg();
  // With ffmpeg, cards and captions are laid over the joined video at fixed places; without it they are drawn on
  // the page, so the video still carries them.
  const laid = ff && (V.captions || V.cards);
  const band = laid && V.captions ? VIDEO_BAND : 0;
  if (!ff && (V.captions || V.cards)) notes.push('ffmpeg is not found, so captions and cards are drawn on the page (their size and place follow each scene) instead of in a fixed band');

  const clips = []; const clipMs = []; const texts = []; const frames = [];
  let truncated = false; let mode = ''; let sheet = null;
  const started = Date.now();
  const widest = Math.max(...settings.viewports);
  const outroItems = script.outro;
  try {
    for (const [i, sc] of script.scenes.entries()) {
      if ((Date.now() - started) / 1000 > V.maxSeconds) { truncated = true; break; }
      const { iframe: target } = targetOf(sc);
      const theme = sc.theme || settings.themes[0];
      const width = sc.viewport || widest;
      let size = { width, height: 800 }; let zoom = 1;
      if (settings.crop === 'content') {
        const b = await sceneBox(browser, target, sc.steps, { width, height: 800 }, theme, settings, sc.mocks, bodiesOf[i]);
        // On the page only when the caption is drawn there: room under the content so it never covers it.
        const room = !laid && V.captions ? CAPTION_BAND : 0;
        const stageH = V.height - band;
        if (b) { zoom = Math.max(1, Math.min(3, Math.floor(Math.min(V.width / b.width, stageH / (b.height + room))))); size = { width: b.width * zoom, height: (b.height + room) * zoom }; }
      }
      // An even size: video encoders refuse odd widths and heights.
      size = { width: size.width + (size.width % 2), height: Math.max(size.height + (size.height % 2), 240) };
      const rec = await openRecorder(browser, { size, theme, zoom, tmpDir, index: i, ring: V.ring });
      mode = mode && mode !== rec.mode ? 'mixed' : rec.mode;
      const { page } = rec;
      await routeMocks(page, sc.mocks, bodiesOf[i]);
      const t0 = Date.now();
      const at = () => Date.now() - t0;
      await page.goto(target, { waitUntil: 'networkidle', timeout: 30000 });
      if (settings.disableAnimations) await page.addStyleTag({ content: NO_ANIMATIONS_CSS });
      await page.evaluate(overlayScript(V.ring));
      if ((V.highlight || (!laid && (V.captions || V.cards))) && !(await page.evaluate(() => !!document.querySelector('[data-zf-evidence]')).catch(() => false))
        && !notes.some((x) => x.startsWith('overlay'))) notes.push(`overlay: the page did not take the layer that draws the rings${laid ? '' : ', cards and captions'}, so the video has none of them; check the contact sheet`);
      const lead = at(); // the blank moment before the page loaded is cut when the scenes are joined
      const rel = () => at() - lead;
      const shot = async (label) => {
        const p = path.join(tmpDir, `frame-${String(frames.length + 1).padStart(3, '0')}.png`);
        await page.screenshot({ path: p });
        frames.push({ file: p, label });
      };
      const card = async (title, text, items) => {
        const ms = cardMs(title, text, items);
        const from = rel();
        if (!laid) await ov(page, 'card', title, text, items);
        await page.waitForTimeout(ms);
        if (!laid) await ov(page, 'card', '', '', []);
        texts.push({ kind: 'card', clip: i, from, to: rel(), title, text, items });
      };
      if (V.cards && (sc.title || sc.description)) await card(sc.title, sc.description, []);
      await page.waitForTimeout(600); // the first state, before anything happens
      if (V.sheet || rec.mode === 'frames') await shot(sc.title ? `${sc.title}: ${L.step.start}` : L.step.start);
      for (const s of sc.steps) {
        if ((Date.now() - started) / 1000 > V.maxSeconds) { truncated = true; break; }
        // A wait with no label is only a pause for the page: no ring, caption, frame or reading time.
        if ((s.wait || s.waitFor) && !s.label) { await runStep(page, s); continue; }
        const label = stepLabel(s, L);
        await page.evaluate(overlayScript(V.ring)); // after a navigation the layer is new
        const sel = selectorOf(s);
        const from = rel();
        if (V.highlight) await ov(page, 'ring', await box(page, sel));
        if (V.captions && !laid) await ov(page, 'caption', label);
        if (V.highlight && sel) await page.waitForTimeout(400); // see the target before it changes
        await runStep(page, s);
        // The step stays until its caption has been read. The target is measured again through the hold: a click
        // often removes or moves it a moment later (a clock that turns to the minutes), and the ring must not stay
        // round an empty spot.
        const until = rel() + Math.max(300, beatFor(V.paceMs, V.captions ? label : '') - (rel() - from));
        do {
          if (V.highlight) await ov(page, 'ring', await box(page, sel));
          await page.waitForTimeout(Math.max(0, Math.min(150, until - rel())));
        } while (rel() < until);
        if ((V.sheet || rec.mode === 'frames') && !s.wait && !s.waitFor) await shot(label);
        if (V.highlight) await ov(page, 'ring', null);
        if (V.captions) texts.push({ kind: 'caption', clip: i, from, to: rel(), text: label });
      }
      if (V.captions && !laid) await ov(page, 'caption', '');
      if (i === script.scenes.length - 1 && outroItems.length && V.cards) await card(L.outro, '', outroItems);
      const ms = at();
      const clip = await rec.stop();
      if (clip) {
        // Measured from the start of the recording, never from its end: the screencast adds a tail of up to about
        // 2 s after the last step, so counting back from the end shifted the picture ahead of the texts. Cut the
        // blank moment before the loaded page and the tail after the last step.
        const startMs = lead + Math.max(0, t0 - (rec.startedAt || t0));
        clips.push({ file: clip, startMs, durMs: ms - lead }); clipMs.push(ms - lead);
      }
    }
    // The images laid over the video: one per caption and card, rendered once with the same style.
    if (laid && clips.length) {
      const pg = await browser.newPage({ viewport: { width: V.width, height: V.height } });
      for (const [k, t] of texts.entries()) {
        await pg.setContent(t.kind === 'card' ? cardHtml(t, { width: V.width, height: V.height }) : captionHtml(t.text, { width: V.width, band: VIDEO_BAND }));
        t.file = path.join(tmpDir, `text-${String(k + 1).padStart(3, '0')}.png`);
        await pg.locator('#t').screenshot({ path: t.file });
      }
      await pg.close();
    }
    // The contact sheet: every step's frame with its caption, in order.
    if (frames.length && (V.sheet || !clips.length)) {
      const strip = await browser.newPage();
      const html = path.join(tmpDir, 'sheet.html');
      fs.writeFileSync(html, stripHtml(frames));
      await strip.goto(pathToFileURL(html).href, { waitUntil: 'load' });
      sheet = path.join(tmpDir, `${clips.length ? 'sheet' : 'flow'}--${name}.png`);
      await strip.locator('body').screenshot({ path: sheet });
      await strip.close();
    }
  } finally { await browser.close(); }

  // Join the scenes, lay the texts over them, add the music, convert.
  const A = settings.audio;
  let outputs = [];
  let format = '';
  if (clips.length && ff) {
    const joined = path.join(tmpDir, 'joined.mp4');
    const placed = laid ? placeOnTimeline(texts.filter((t) => t.file), clipMs) : [];
    const total = clipMs.reduce((a, b) => a + b, 0);
    // A text that ends just before the video does stays to the last frame, so the page does not flash under it.
    const overlays = placed.map((t) => ({ file: t.file, x: 0, y: t.kind === 'card' ? 0 : V.height - VIDEO_BAND, from: t.from, ...(total - t.to < 800 ? { to: total + 100, hold: true } : { to: t.to }) }));
    const j = ffmpeg(composeArgs(clips, joined, { width: V.width, height: V.height, band, overlays }));
    if (!j.ok) { notes.push(`ffmpeg could not join the scenes (${j.error}); kept them apart`); outputs = clips.map((c) => c.file); format = path.extname(clips[0].file).slice(1); }
    else {
      const seconds = duration(joined) || clipMs.reduce((a, b) => a + b, 0) / 1000;
      const music = musicFor(A, seconds, tmpDir, root);
      if (music.error) notes.push(music.error);
      format = V.format;
      const out = path.join(tmpDir, `video--${name}.${format}`);
      if (music.file && format === 'gif') notes.push('gif has no sound; set evidence.video.format to mp4 to hear the music');
      const sound = music.file && format !== 'gif' ? addSound({ video: joined, out, seconds, music: music.file, audio: A, format }) : null;
      if (sound?.error) notes.push(sound.error);
      if (!sound?.file) {
        if (format === 'mp4') fs.renameSync(joined, out);
        else if (!ffmpeg(convertArgs(joined, out, format)).ok) { fs.renameSync(joined, out.replace(/\.\w+$/, '.mp4')); format = 'mp4'; notes.push(`ffmpeg could not convert to ${V.format}; kept mp4`); }
      }
      outputs = [fs.existsSync(out) ? out : out.replace(/\.\w+$/, '.mp4')];
    }
  } else if (clips.length) {
    format = path.extname(clips[0].file).slice(1);
    notes.push(`ffmpeg is not found (PATH, ZF_FFMPEG, evidence.ffmpeg or ffmpeg-static): ${clips.length > 1 ? 'each scene is its own video' : 'the video stays as recorded'}${format === 'mp4' ? ' (AV1, which some players, Safari among them, do not open)' : ''}${A.music !== 'none' ? ', with no music' : ''}`);
    outputs = clips.map((c, i) => { const f = path.join(tmpDir, `video--${name}${clips.length > 1 ? `--${i + 1}` : ''}${path.extname(c.file)}`); fs.renameSync(c.file, f); return f; });
  } else {
    format = 'png-steps';
    notes.push('no video recorder (Playwright\'s ffmpeg is not installed: npx playwright install ffmpeg, with the person\'s yes); saved the flow as numbered step frames in one image');
  }
  const note = typeof flags.note === 'string' ? flags.note : '';
  const c = collect(root, config, flags.id, outputs, note);
  const s = sheet && collect(root, config, flags.id, [sheet], clips.length ? L.sheet : note);
  // The script next to the video, so it can be recorded again after a fix.
  const dir = evidenceDir(root, config, flags.id);
  fs.writeFileSync(path.join(dir, `video--${name}.script.json`), `${JSON.stringify(script, null, 2)}\n`);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  const out = { files: c.copied, sheet: s ? s.copied[0] : null, format, recorder: mode, scenes: script.scenes.length, seconds: Math.round((Date.now() - started) / 1000), truncated,
    texts: laid ? 'laid over the video' : 'on the page', kept: c.kept, ...(notes.length ? { notes } : {}) };
  console.log(flags.json ? JSON.stringify(out, null, 2) : `${out.files.length ? `video: ${out.files.join(', ')}` : 'no video'}${out.sheet ? `; contact sheet: ${out.sheet}` : ''} (${format}, ${out.scenes} scene(s), ${out.seconds}s${truncated ? ', cut at the limit' : ''})${notes.length ? `\n${notes.join('\n')}` : ''}`);
}
