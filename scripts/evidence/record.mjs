#!/usr/bin/env node
// Records a short video of a flow for a delivery, with the steps the test already checks, capped at
// evidence.video.maxSeconds. Saves it into the delivery's evidence folder (converted to mp4 or gif when
// evidence.video.format asks for it and ffmpeg is on PATH; otherwise webm, and it says so).
// Usage: record.mjs --id <delivery> (--story <id> [--base <url>] | --url <url>) --steps <steps.json> [--note "..."] [--json]
// steps.json: [{ "click": "<selector>" }, { "fill": ["<selector>", "text"] }, { "press": "Enter" }, { "hover": "<selector>" },
//              { "waitFor": "<selector>" }, { "wait": 500 }]
// Exit 3 when Playwright is not installed; 4 when video is turned off in the config.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { evidenceSettings, labelsFor, slug, loadPlaywright, launchBrowser, contentClip, NO_ANIMATIONS_CSS } from '../lib/evidence.mjs';
import { storyUrls, resolveBase } from '../ui/capture.mjs';
import { currentPorts } from '../delivery/ports.mjs';
import { collect } from './collect.mjs';

export function stripHtml(frames) {
  const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const cell = (f, i) => `<figure><figcaption>${i + 1}. ${esc(f.label)}</figcaption><img src="${pathToFileURL(f.file).href}"></figure>`;
  return `<!doctype html><html><head><style>body{margin:0;padding:16px;display:grid;grid-template-columns:repeat(${Math.min(frames.length, 3)},auto);gap:16px;background:#fff;font:600 15px system-ui,sans-serif;color:#222;width:max-content}figure{margin:0}figcaption{margin:0 0 6px}img{display:block;max-width:480px;border:1px solid #ccc}</style></head><body>${frames.map(cell).join('')}</body></html>`;
}

export const STEP_KINDS = ['click', 'fill', 'press', 'hover', 'waitFor', 'wait'];

// A step as a person reads it: 'clique em "Aumentar"' rather than the selector.
export function stepLabel(s, L) {
  const [k, v] = Object.entries(s)[0];
  const sel = Array.isArray(v) ? v[0] : String(v);
  const name = sel.match(/aria-label=["']?([^"'\]]+)/)?.[1] || sel.match(/has-text\(["']([^"']+)/)?.[1] || sel.match(/text=["']?([^"']+)/)?.[1];
  if (k === 'press') return `${L.step.press} ${v}`;
  const what = name ? `"${name}"` : sel;
  return k === 'fill' ? `${L.step.fill} ${what}: "${v[1] ?? ''}"` : `${L.step[k] || k} ${what}`;
}

export function validateSteps(steps) {
  if (!Array.isArray(steps) || !steps.length) return 'steps must be a non-empty list';
  for (const [i, s] of steps.entries()) {
    const k = Object.keys(s || {});
    if (k.length !== 1 || !STEP_KINDS.includes(k[0])) return `step ${i + 1}: use one of ${STEP_KINDS.join(', ')}`;
  }
  return null;
}

// The area a flow uses: the union of the content box after load and after each step, from the top-left corner,
// so the recorded viewport keeps the page layout. Null when nothing is measured.
async function flowBox(browser, target, steps, viewport, settings) {
  const ctx = await browser.newContext({ viewport, colorScheme: settings.themes[0] });
  try {
    const page = await ctx.newPage();
    await page.goto(target, { waitUntil: 'networkidle', timeout: 30000 });
    if (settings.disableAnimations) await page.addStyleTag({ content: NO_ANIMATIONS_CSS });
    let r = await contentClip(page, 24);
    for (const s of steps) {
      await runStep(page, s, 0);
      const c = await contentClip(page, 24);
      if (c && r) r = { x: Math.min(r.x, c.x), y: Math.min(r.y, c.y), width: Math.max(r.x + r.width, c.x + c.width) - Math.min(r.x, c.x), height: Math.max(r.y + r.height, c.y + c.height) - Math.min(r.y, c.y) };
      else r = r || c;
    }
    if (!r) return null;
    return { width: Math.min(viewport.width, Math.ceil(r.x + r.width)), height: Math.min(viewport.height, Math.ceil(r.y + r.height)) };
  } catch { return null; } finally { await ctx.close(); }
}

async function runStep(page, s, beat = 800) {
  if (s.click) await page.click(s.click);
  else if (s.fill) await page.fill(s.fill[0], String(s.fill[1] ?? ''));
  else if (s.press) await page.keyboard.press(s.press);
  else if (s.hover) await page.hover(s.hover);
  else if (s.waitFor) await page.waitForSelector(s.waitFor);
  else if (s.wait) await page.waitForTimeout(Number(s.wait));
  if (beat) await page.waitForTimeout(beat); // a beat between steps so a person can follow the video
}

const hasFfmpeg = () => spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', shell: process.platform === 'win32' }).status === 0;

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  if (typeof flags.id !== 'string' || (!flags.story && !flags.url) || typeof flags.steps !== 'string') {
    console.error('Usage: record.mjs --id <delivery> (--story <id> [--base <url>] | --url <url>) --steps <steps.json> [--note "..."] [--json]');
    process.exit(2);
  }
  const { root, config } = loadConfig();
  const settings = evidenceSettings(config);
  if (!settings.video.enabled) { console.error('Video is turned off (evidence.video.enabled is false); take an after screenshot instead.'); process.exit(4); }
  const steps = JSON.parse(fs.readFileSync(path.resolve(flags.steps), 'utf8'));
  const bad = validateSteps(steps);
  if (bad) { console.error(bad); process.exit(2); }
  let target, link, name;
  if (flags.story) {
    const base = typeof flags.base === 'string' ? flags.base : resolveBase(config.ui?.storybookUrl, currentPorts().ports.storybook);
    ({ iframe: target, link } = storyUrls(base, flags.story)); name = flags.story;
  } else { target = link = flags.url; name = typeof flags.name === 'string' ? flags.name : (new URL(flags.url).pathname.split('/').filter(Boolean).pop() || 'page').replace(/\.[a-z]+$/i, ''); }
  const pw = await loadPlaywright(root);
  if (!pw) { console.error(`Playwright is not installed. Record ${link} by hand, or install it with the person's yes.`); process.exit(3); }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-record-'));
  const width = Math.max(...settings.viewports);
  const browser = await launchBrowser(pw);
  if (!browser) { console.error(`No browser could start (Playwright's Chromium, Chrome or Edge). Record ${link} by hand.`); process.exit(3); }
  // With crop "content", a dry run of the steps measures the area the flow uses, and the video records only that
  // area, scaled up so a small component stays readable. Otherwise it records the whole viewport.
  let view = { width, height: 800 }; let scale = 1;
  if (settings.crop === 'content') {
    const box = await flowBox(browser, target, steps, { width, height: 800 }, settings);
    if (box) { view = box; scale = Math.max(1, Math.min(3, Math.floor(960 / box.width))); }
  }
  // Playwright records video with its own ffmpeg build; without it, each step becomes a frame of a numbered strip.
  let context; let page; let video = true;
  try {
    const size = { width: view.width * scale, height: view.height * scale };
    context = await browser.newContext({ viewport: size, colorScheme: settings.themes[0], recordVideo: { dir: tmpDir, size } });
    page = await context.newPage();
    // CSS zoom enlarges the page itself, so the video frames stay sharp (Playwright would only stretch a small video).
    if (scale > 1) await page.addInitScript((z) => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.zoom = String(z); }), scale);
  } catch (e) {
    if (!/ffmpeg/i.test(String(e.message))) throw e;
    video = false;
    if (context) await context.close().catch(() => {});
    context = await browser.newContext({ viewport: { width, height: 800 }, colorScheme: settings.themes[0] });
    page = await context.newPage();
  }
  const started = Date.now();
  const frames = [];
  const frame = async (label) => { const p = path.join(tmpDir, `frame-${String(frames.length + 1).padStart(2, '0')}.png`); const clip = settings.crop === 'content' ? await contentClip(page, 24) : null; await page.screenshot({ path: p, ...(clip ? { clip } : {}) }); frames.push({ file: p, label }); };
  let truncated = false;
  try {
    await page.goto(target, { waitUntil: 'networkidle', timeout: 30000 });
    if (settings.disableAnimations) await page.addStyleTag({ content: NO_ANIMATIONS_CSS });
    const L = labelsFor(config.languages?.specs);
    if (!video) await frame(L.step.start); else await page.waitForTimeout(800); // hold the first state so a person sees where the flow starts
    for (const s of steps) {
      if ((Date.now() - started) / 1000 > settings.video.maxSeconds) { truncated = true; break; }
      await runStep(page, s);
      if (!video && !s.wait && !s.waitFor) await frame(stepLabel(s, L));
    }
  } finally { await context.close(); }
  let file; let format; let note = '';
  if (video) {
    await browser.close();
    const raw = fs.readdirSync(tmpDir).find((x) => x.endsWith('.webm'));
    file = path.join(tmpDir, `video--${slug(name)}.webm`);
    fs.renameSync(path.join(tmpDir, raw), file);
    format = 'webm';
    if (settings.video.format !== 'webm') {
      if (hasFfmpeg()) {
        const out = file.replace(/\.webm$/, `.${settings.video.format}`);
        const args = settings.video.format === 'gif' ? ['-y', '-i', file, '-vf', 'fps=10,scale=960:-1:flags=lanczos', out] : ['-y', '-i', file, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out];
        if (spawnSync('ffmpeg', args, { stdio: 'ignore', shell: process.platform === 'win32' }).status === 0) { file = out; format = settings.video.format; }
        else note = `ffmpeg could not convert to ${settings.video.format}; kept webm`;
      } else note = `ffmpeg is not on PATH; kept webm instead of ${settings.video.format}`;
    }
  } else {
    const strip = await browser.newPage();
    const html = path.join(tmpDir, 'strip.html');
    fs.writeFileSync(html, stripHtml(frames));
    await strip.goto(pathToFileURL(html).href, { waitUntil: 'load' });
    file = path.join(tmpDir, `flow--${slug(name)}.png`);
    await strip.locator('body').screenshot({ path: file });
    await browser.close();
    format = 'png-steps';
    note = 'no video recorder (Playwright\'s ffmpeg is not installed: npx playwright install ffmpeg, with the person\'s yes); saved the flow as numbered step frames in one image';
  }
  const c = collect(root, config, flags.id, [file], typeof flags.note === 'string' ? flags.note : '');
  fs.rmSync(tmpDir, { recursive: true, force: true });
  const out = { link, file: c.copied[0], format, seconds: Math.round((Date.now() - started) / 1000), truncated, kept: c.kept, ...(note ? { note } : {}) };
  console.log(flags.json ? JSON.stringify(out, null, 2) : `${format === 'png-steps' ? 'flow steps' : 'video'} in ${out.file} (${format}, ${out.seconds}s${truncated ? ', cut at the limit' : ''})${note ? `; ${note}` : ''}`);
}
