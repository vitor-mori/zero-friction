#!/usr/bin/env node
// Takes the before or after screenshots of one story or page for a delivery: one per viewport × theme from the
// config's `evidence` settings, saved into the delivery's evidence folder and listed in its index.md.
// Usage: shoot.mjs --id <delivery> --label before|after (--story <id> [--base <storybook url>] | --url <url> | --playground <name>) [--name <short>] [--note "..."] [--json]
// Exit 3 when Playwright is not installed; 1 when the page logged console errors (the shots are still saved).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { evidenceSettings, shotName, loadPlaywright, launchBrowser, contentClip, NO_ANIMATIONS_CSS } from '../lib/evidence.mjs';
import { storyUrls, resolveBase, resolvePage } from '../ui/capture.mjs';
import { currentPorts } from '../delivery/ports.mjs';
import { collect } from './collect.mjs';

export async function shoot(pw, { target, name, label, settings, outDir }) {
  const browser = await launchBrowser(pw);
  if (!browser) return null;
  const files = []; const errors = [];
  try {
    for (const theme of settings.themes) for (const width of settings.viewports) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: settings.deviceScaleFactor, colorScheme: theme, reducedMotion: settings.disableAnimations ? 'reduce' : 'no-preference' });
      const page = await context.newPage();
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(target, { waitUntil: 'networkidle', timeout: 30000 });
      if (settings.disableAnimations) await page.addStyleTag({ content: NO_ANIMATIONS_CSS });
      const file = path.join(outDir, shotName(label, name, width, theme, settings.imageFormat));
      const clip = !settings.fullPage && settings.crop === 'content' ? await contentClip(page) : null;
      await page.screenshot({
        path: file, fullPage: settings.fullPage && !clip, ...(clip ? { clip } : {}), type: settings.imageFormat,
        ...(settings.imageFormat === 'jpeg' ? { quality: settings.jpegQuality } : {}),
        mask: settings.mask.map((s) => page.locator(s)), animations: settings.disableAnimations ? 'disabled' : 'allow',
      });
      files.push(file);
      await context.close();
    }
  } finally { await browser.close(); }
  return { files, errors: [...new Set(errors)] };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const label = flags.label;
  if (typeof flags.id !== 'string' || !['before', 'after'].includes(label) || (!flags.story && !flags.url && !flags.playground)) {
    console.error('Usage: shoot.mjs --id <delivery> --label before|after (--story <id> [--base <url>] | --url <url> | --playground <name>) [--name <short>] [--note "..."] [--json]');
    process.exit(2);
  }
  const { root, config } = loadConfig();
  const settings = evidenceSettings(config);
  let target, link, name;
  if (flags.story) {
    const base = typeof flags.base === 'string' ? flags.base : resolveBase(config.ui?.storybookUrl, currentPorts().ports);
    ({ iframe: target, link } = storyUrls(base, flags.story)); name = flags.story;
  } else { target = link = resolvePage(flags, config, currentPorts().ports); name = typeof flags.name === 'string' ? flags.name : typeof flags.playground === 'string' && new URL(target).pathname === '/' ? flags.playground : (new URL(target).pathname.split('/').filter(Boolean).pop() || 'page').replace(/\.[a-z]+$/i, ''); }
  const pw = await loadPlaywright(root);
  if (!pw) { console.error(`Playwright is not installed. Open ${link} by hand, or install it with the person's yes.`); process.exit(3); }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-shoot-'));
  try {
    const r = await shoot(pw, { target, name, label, settings, outDir: tmpDir });
    if (!r) { console.error(`No browser could start (Playwright's Chromium, Chrome or Edge). Open ${link} by hand.`); process.exit(3); }
    const c = collect(root, config, flags.id, r.files, typeof flags.note === 'string' ? flags.note : '');
    const out = { link, dir: c.dir, files: c.copied, kept: c.kept, consoleErrors: r.errors };
    console.log(flags.json ? JSON.stringify(out, null, 2) : `${c.copied.length} ${label} shot(s) in ${c.dir}${r.errors.length ? `; console errors: ${r.errors.length}` : ''}`);
    process.exit(r.errors.length ? 1 : 0);
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
}
