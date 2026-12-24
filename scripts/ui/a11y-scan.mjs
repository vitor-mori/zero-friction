#!/usr/bin/env node
// Runs axe-core on a story or page in a real browser and lists the WCAG violations it can detect automatically.
// Uses the project's own Playwright and axe-core (or @axe-core/playwright, which ships axe-core); installs nothing.
// Automated rules catch only part of the problems (keyboard flow, focus order, meaning of names and announcements
// still need a person or a keyboard walk), so a clean scan is a floor, not a pass.
// Usage: a11y-scan.mjs (--story <id> | --url <url> | --playground <name>) [--tags wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa] [--include <css>] [--width 1280] [--json]
// Exit codes: 0 no violations, 1 violations found, 2 usage, 3 Playwright or axe-core is not installed, or no browser starts.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { currentPorts } from '../delivery/ports.mjs';
import { launchBrowser, loadPlaywright } from '../lib/evidence.mjs';
import { storyUrls, resolveBase, resolvePage } from './capture.mjs';

export const DEFAULT_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// The axe-core source the project already has, from axe-core itself or from the copy @axe-core/playwright depends on.
export function findAxeSource(root) {
  const req = createRequire(path.join(root, 'package.json'));
  const tries = [() => req.resolve('axe-core/axe.min.js'), () => createRequire(req.resolve('@axe-core/playwright')).resolve('axe-core/axe.min.js')];
  for (const t of tries) {
    try { const f = t(); if (fs.existsSync(f)) return f; } catch { /* next */ }
  }
  return null;
}

// Short report lines: rule, impact, how many nodes, the first selectors, the help link.
export function summarize(violations) {
  return violations
    .map((v) => ({ id: v.id, impact: v.impact || 'unknown', help: v.help, helpUrl: v.helpUrl, wcag: (v.tags || []).filter((t) => /^wcag\d/.test(t)), nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => [].concat(n.target).join(' ')) }))
    .sort((a, b) => ['critical', 'serious', 'moderate', 'minor', 'unknown'].indexOf(a.impact) - ['critical', 'serious', 'moderate', 'minor', 'unknown'].indexOf(b.impact));
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  let target;
  if (flags.story) target = storyUrls(resolveBase(config.ui?.storybookUrl, currentPorts().ports), flags.story).iframe;
  else if (flags.url || flags.playground) target = resolvePage(flags, config, currentPorts().ports);
  else { console.error('Usage: a11y-scan.mjs (--story <id> | --url <url> | --playground <name>) [--tags a,b] [--include <css>] [--width 1280] [--json]'); process.exit(2); }
  const pw = await loadPlaywright(root);
  const axe = findAxeSource(root);
  if (!pw || !axe) {
    console.error(`${!pw ? 'Playwright' : 'axe-core'} is not installed in this project. Use the project's own check (the workshop's a11y addon, an e2e test with axe) or offer to add ${!pw ? 'playwright' : 'axe-core'} as a dev dependency, with the person's yes.`);
    process.exit(3);
  }
  const browser = await launchBrowser(pw);
  if (!browser) { console.error('No browser could start (Playwright\'s Chromium, Chrome or Edge).'); process.exit(3); }
  const tags = list(flags.tags).length ? list(flags.tags) : DEFAULT_TAGS;
  let result;
  try {
    const page = await browser.newPage({ viewport: { width: Number(flags.width || 1280), height: 900 } });
    await page.goto(target, { waitUntil: 'networkidle', timeout: 30000 });
    await page.addScriptTag({ content: fs.readFileSync(axe, 'utf8') });
    result = await page.evaluate(async ({ tags, include }) => {
      const r = await axe.run(include ? { include: [include] } : document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations', 'incomplete'] });
      return { violations: r.violations, incomplete: r.incomplete.length };
    }, { tags, include: typeof flags.include === 'string' ? flags.include : null });
  } finally { await browser.close(); }
  const rows = summarize(result.violations);
  if (flags.json) console.log(JSON.stringify({ target, tags, violations: rows, needsReview: result.incomplete }, null, 2));
  else {
    if (!rows.length) console.log(`No automatic violations on ${target} (${tags.join(', ')}). ${result.incomplete} check(s) need a person to confirm.`);
    for (const r of rows) console.log(`${r.impact} ${r.id} (${r.wcag.join(', ') || 'best practice'}): ${r.help}, ${r.nodes} node(s): ${r.targets.join(' | ')}`);
  }
  process.exit(rows.length ? 1 : 0);
}
