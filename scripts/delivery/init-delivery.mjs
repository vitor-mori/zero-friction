#!/usr/bin/env node
// Creates .zero-friction/deliveries/<id>/plan.md and one <block>.md per block, from templates/.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { loadConfig, deliveriesDir, deliveryDir, PLUGIN_ROOT } from '../lib/config.mjs';
import { validId } from '../lib/delivery.mjs';
import { relPosix } from '../lib/run.mjs';

const readTemplate = (name) => fs.readFileSync(path.join(PLUGIN_ROOT, 'scripts', 'delivery', 'templates', name), 'utf8').replace(/\r\n/g, '\n');

// templates/plan.md with its placeholders emptied and its one block section repeated per block.
export function renderPlan(tpl, id, title, specs, blocks, reason = '', decisions = []) {
  const start = tpl.indexOf('### {{block-name}}');
  const end = tpl.search(/^## State/m);
  const section = tpl.slice(start, end).trimEnd();
  const fill = (b) => section
    .replace('{{block-name}}', b).replace('{{paths or globs}}', '').replace(/\{\{public names[^}]*\}\}/, 'none')
    .replace('{{other block or none}}', 'none').replace(/\{\{[^}]*\}\}/g, '').replace(/ \(check: \)$/m, '');
  return (tpl.slice(0, start) + blocks.map(fill).join('\n\n') + '\n\n' + tpl.slice(end))
    .replace('{{ID}}', id).replace('{{Title}}', title).replace('{{area/subject, area/subject}}', specs.join(', '))
    .replace(/^Reason: \{\{[^}]*\}\}$/m, `Reason: ${reason}`).replace(/^Decisions: \{\{[^}]*\}\}$/m, `Decisions: ${decisions.length ? decisions.join(', ') : 'none'}`)
    .replace('{{2-3 sentences}}', 'not started').replace('{{one line}}', 'implement the blocks')
    .replace(/^Limits: \{\{[^}]*\}\}$/m, 'Limits: none').replace(/^\{\{for a visible change[^}]*\}\}$/m, '');
}

export function initDelivery(root, config, id, title, specs = [], blocks = [], reason = '', decisions = []) {
  if (!validId(id)) throw new Error(`Invalid delivery id "${id}": use letters, digits, dot, dash or underscore.`);
  // The plan goes in the checkout the session works in (a linked worktree keeps its own), never in another one.
  const dir = path.join(deliveriesDir(root), id);
  const existing = deliveryDir(root, id);
  if (fs.existsSync(path.join(existing, 'plan.md'))) throw new Error(existing === dir ? `Delivery ${id} already exists at ${dir}.` : `Delivery ${id} already exists in another checkout, at ${existing}. Continue it there, or move that folder to ${dir} if the work happens here.`);
  // Block names are checked before the folder exists, so a refused name leaves nothing behind. "plan" would write
  // its block file over plan.md.
  const names = blocks.length ? blocks : ['main'];
  for (const b of names) if (!validId(b) || b.toLowerCase() === 'plan') throw new Error(`Invalid block name "${b}".`);
  const twice = names.find((b, i) => names.indexOf(b) !== i);
  if (twice) throw new Error(`Block name "${twice}" is given twice.`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plan.md'), renderPlan(readTemplate('plan.md'), id, title, specs, names, reason, decisions));
  const tpl = readTemplate('block.md');
  for (const b of names) {
    fs.writeFileSync(path.join(dir, `${b}.md`), tpl.replace('{{block-name}}', b).replace('{{2-3 sentences}}', 'not started').replace('{{one line}}', 'start the block').replace('{{comma-separated paths}}', 'none').replace('{{what was reused or generated, or why nothing was}}', 'not yet'));
  }
  return dir;
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs();
  const [id, title = ''] = _;
  if (!id) { console.error('Usage: init-delivery.mjs <id> "<title>" [--specs a,b] [--blocks x,y] [--reason "why"]'); process.exit(2); }
  try {
    const { root, config } = loadConfig();
    console.log(relPosix(root, initDelivery(root, config, id, title, list(flags.specs), list(flags.blocks), typeof flags.reason === 'string' ? flags.reason : '', list(flags.decisions))));
  } catch (e) { console.error(e.message); process.exit(1); }
}
