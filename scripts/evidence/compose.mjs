#!/usr/bin/env node
// Puts each before/after pair of a delivery side by side in one image (when evidence.beforeAfter is
// "side-by-side"), labelled in the specs language, and lists the new images in index.md.
// Usage: compose.mjs --id <delivery> [--json]. Exit 3 when Playwright is not installed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, evidenceDir } from '../lib/config.mjs';
import { evidenceSettings, pairShots, labelsFor, loadPlaywright, launchBrowser } from '../lib/evidence.mjs';
import { collect } from './collect.mjs';

export function pairHtml(before, after, L) {
  const img = (f, t) => `<figure><figcaption>${t}</figcaption><img src="${pathToFileURL(f).href}"></figure>`;
  return `<!doctype html><html><head><style>body{margin:0;display:flex;gap:16px;padding:16px;background:#fff;font:600 16px system-ui,sans-serif;color:#222;width:max-content}figure{margin:0}figcaption{margin:0 0 8px}img{display:block;border:1px solid #ccc}</style></head><body>${img(before, L.before)}${img(after, L.after)}</body></html>`;
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  if (typeof flags.id !== 'string') { console.error('Usage: compose.mjs --id <delivery> [--json]'); process.exit(2); }
  const { root, config } = loadConfig();
  const settings = evidenceSettings(config);
  const dir = evidenceDir(root, config, flags.id);
  const pairs = fs.existsSync(dir) ? pairShots(fs.readdirSync(dir)).filter((p) => p.before && p.after) : [];
  if (settings.beforeAfter !== 'side-by-side' || !pairs.length) {
    console.log(flags.json ? JSON.stringify({ composed: [], reason: settings.beforeAfter !== 'side-by-side' ? 'beforeAfter is separate' : 'no before/after pair' }) : 'Nothing to compose.');
    process.exit(0);
  }
  const pw = await loadPlaywright(root);
  if (!pw) { console.error('Playwright is not installed; the before and after images stay separate.'); process.exit(3); }
  const L = labelsFor(config.languages?.specs);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-compose-'));
  const browser = await launchBrowser(pw);
  if (!browser) { console.error('No browser could start; the before and after images stay separate.'); process.exit(3); }
  const made = [];
  try {
    for (const p of pairs) {
      const page = await browser.newPage({ deviceScaleFactor: 1 });
      const html = path.join(tmpDir, `${p.key}.html`);
      fs.writeFileSync(html, pairHtml(path.join(dir, p.before), path.join(dir, p.after), L));
      await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
      const out = path.join(tmpDir, `pair--${p.key}.${p.ext}`);
      await page.locator('body').screenshot({ path: out, type: p.ext === 'jpg' ? 'jpeg' : 'png' });
      made.push(out);
      await page.close();
    }
  } finally { await browser.close(); }
  const c = collect(root, config, flags.id, made, `${L.before} | ${L.after}`);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log(flags.json ? JSON.stringify({ composed: c.copied }, null, 2) : `${c.copied.length} side-by-side image(s) in ${c.dir}`);
}
