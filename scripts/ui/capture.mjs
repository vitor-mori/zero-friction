#!/usr/bin/env node
// Opens a story or page, takes a screenshot, collects console errors and prints the direct link.
// Exit 3 when Playwright is not installed.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, evidenceDir } from '../lib/config.mjs';
import { currentPorts } from '../delivery/ports.mjs';
import { launchBrowser } from '../lib/evidence.mjs';

export function storyUrls(base, storyId) {
  const b = base.replace(/\/$/, '');
  return { iframe: `${b}/iframe.html?id=${encodeURIComponent(storyId)}&viewMode=story`, link: `${b}/?path=/story/${encodeURIComponent(storyId)}` };
}

export function resolveBase(configured, port) { return (configured || 'http://localhost:{port}').replace('{port}', String(port)); }

async function loadPlaywright(root) {
  try { return createRequire(path.join(root, 'package.json'))('playwright'); } catch {}
  try { return await import('playwright'); } catch { return null; }
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs();
  const { root, config } = loadConfig();
  let target, link;
  if (flags.story) {
    const u = storyUrls(resolveBase(config.ui?.storybookUrl, currentPorts().ports.storybook), flags.story);
    target = u.iframe; link = u.link;
  } else if (flags.url) { target = link = flags.url; }
  else { console.error('Usage: capture.mjs (--story <id> | --url <url>) [--width 1280] [--id <delivery>] [--out file.png]'); process.exit(2); }
  const pw = await loadPlaywright(root);
  if (!pw) { console.error(`Playwright is not installed. Open ${link} by hand, or install it with the person's yes.`); process.exit(3); }
  const width = Number(flags.width || 1280);
  const name = `${(flags.story || 'page').replace(/[^\w-]/g, '_')}-${width}.png`;
  // With --id the capture goes straight into that delivery's evidence folder.
  const out = flags.out || (typeof flags.id === 'string' ? path.join(evidenceDir(root, config, flags.id), name) : path.join(root, '.zero-friction', 'captures', name));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const browser = await launchBrowser(pw);
  if (!browser) { console.error(`No browser could start (Playwright's Chromium, Chrome or Edge). Open ${link} by hand.`); process.exit(3); }
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(target, { waitUntil: 'networkidle', timeout: 30000 });
    await page.screenshot({ path: out, fullPage: true });
  } finally { await browser.close(); }
  console.log(JSON.stringify({ link, screenshot: out, width, consoleErrors: errors }, null, 2));
  process.exit(errors.length ? 1 : 0);
}
