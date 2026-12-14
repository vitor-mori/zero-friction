#!/usr/bin/env node
// Checks that capture.mjs and the evidence scripts can run here: Playwright loads from the project and a Chromium
// starts (Playwright's own build, or the installed Chrome or Edge). Opens no page and writes no file.
// Usage: check-browser.mjs [--root dir] [--json]
// Exit 0 ready; 3 Playwright is not installed; 5 Playwright is installed but no browser starts.
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadPlaywright, launchBrowser } from '../lib/evidence.mjs';

export async function checkBrowser(root, { load = loadPlaywright, launch = launchBrowser } = {}) {
  const pw = await load(root);
  if (!pw) return { code: 3, playwright: false, message: 'Playwright is not installed in this project: screenshots and evidence fall back to links. Install it only with the person\'s yes.' };
  const browser = await launch(pw);
  if (!browser) return { code: 5, playwright: true, browser: false, message: 'Playwright is installed but no Chromium starts (its own build, Chrome or Edge). `npx playwright install chromium` downloads one, after the person\'s yes.' };
  await browser.close();
  return { code: 0, playwright: true, browser: true, message: 'Playwright and a browser are ready.' };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const r = await checkBrowser(path.resolve(flags.root || process.cwd()));
  console.log(flags.json ? JSON.stringify(r) : r.message);
  process.exit(r.code);
}
