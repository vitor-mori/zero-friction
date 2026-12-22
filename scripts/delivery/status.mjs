#!/usr/bin/env node
// Lists open deliveries with age, items, block statuses and pending decisions.
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, deliveriesDir } from '../lib/config.mjs';
import { listDeliveries, ageDays } from '../lib/delivery.mjs';
import { listItems } from './backlog.mjs';

export function status(root, config, now = Date.now()) {
  return listDeliveries(deliveriesDir(root, config)).map((d) => ({
    id: d.id, title: d.title, specs: d.specs, ageDays: ageDays(d.mtime, now),
    stale: ageDays(d.mtime, now) > (config.staleDeliveryDays ?? 3),
    items: d.items, blocks: d.blocks.map((b) => ({ name: b.name, status: b.status })),
    pendingDecisions: d.pending, nextStep: d.state['Next step'] || '',
  }));
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  const rows = status(root, config);
  if (flags.json) { console.log(JSON.stringify(rows, null, 2)); process.exit(0); }
  const planned = listItems(root, config).length;
  if (!rows.length) { console.log(`No open deliveries.${planned ? ` ${planned} item(s) planned for later (backlog.mjs list).` : ''}`); process.exit(0); }
  for (const r of rows) {
    console.log(`${r.id} ${r.title} — ${r.items.done}/${r.items.total} items, ${r.ageDays}d${r.stale ? ' (stale)' : ''}`);
    for (const b of r.blocks) console.log(`  block ${b.name}: ${b.status}`);
    for (const p of r.pendingDecisions) console.log(`  decision${p.block ? ` (${p.block})` : ''}: ${p.text.replace(/\n/g, ' / ')}`);
    if (r.nextStep) console.log(`  next: ${r.nextStep}`);
  }
  if (planned) console.log(`${planned} item(s) planned for later (backlog.mjs list).`);
}
