#!/usr/bin/env node
// Creates .zero-friction/deliveries/<id>/plan.md and one <block>.md per block.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { loadConfig, deliveriesDir, PLUGIN_ROOT } from '../lib/config.mjs';
import { validId } from '../lib/delivery.mjs';
import { relPosix } from '../lib/run.mjs';

export function initDelivery(root, config, id, title, specs = [], blocks = []) {
  if (!validId(id)) throw new Error(`Invalid delivery id "${id}": use letters, digits, dot, dash or underscore.`);
  const dir = path.join(deliveriesDir(root, config), id);
  if (fs.existsSync(path.join(dir, 'plan.md'))) throw new Error(`Delivery ${id} already exists at ${dir}.`);
  fs.mkdirSync(dir, { recursive: true });
  const names = blocks.length ? blocks : ['main'];
  for (const b of names) if (!validId(b)) throw new Error(`Invalid block name "${b}".`);
  const blockSections = names.map((b) => `### ${b}\nFiles: \nInterfaces: none\nDepends on: none\n\nReuse and generation:\n- Similar code found: \n- Generator: \n- Shared piece: \n\n- [ ] `).join('\n\n');
  const plan = `# ${id} ${title}\n\nSpecs: ${specs.join(', ')}\n\n## Blocks\n\n${blockSections}\n\n## State (updated at every stop)\n\nSummary: not started\nPending decisions: none\nNext step: implement the blocks\n`;
  fs.writeFileSync(path.join(dir, 'plan.md'), plan);
  const tpl = fs.readFileSync(path.join(PLUGIN_ROOT, 'scripts', 'delivery', 'templates', 'block.md'), 'utf8');
  for (const b of names) {
    fs.writeFileSync(path.join(dir, `${b}.md`), tpl.replace('{{block-name}}', b).replace('{{2-3 sentences}}', 'not started').replace('{{one line}}', 'start the block').replace('{{comma-separated paths}}', 'none').replace('{{what was reused or generated, or why nothing was}}', 'not yet'));
  }
  return dir;
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs();
  const [id, title = ''] = _;
  if (!id) { console.error('Usage: init-delivery.mjs <id> "<title>" [--specs a,b] [--blocks x,y]'); process.exit(2); }
  try {
    const { root, config } = loadConfig();
    console.log(relPosix(root, initDelivery(root, config, id, title, list(flags.specs), list(flags.blocks))));
  } catch (e) { console.error(e.message); process.exit(1); }
}
