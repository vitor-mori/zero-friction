#!/usr/bin/env node
// Lists open deliveries with age, items, block statuses and pending decisions, and the other checkouts working on
// the same base with the files they changed (siblings), so a second delivery sees a shared file before editing it.
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, deliveriesDir, checkoutRoot, mainCheckoutRoot, DELIVERIES } from '../lib/config.mjs';
import { allCheckouts, samePath } from '../lib/worktree-paths.mjs';
import { listDeliveries, ageDays } from '../lib/delivery.mjs';
import { listItems } from './backlog.mjs';
import { siblingWork, describeSiblings } from '../lib/sibling-work.mjs';

// The plans of the other checkouts of the repository (main checkout first, then the linked worktrees), each with the
// checkout that holds it: [{ top, where, deliveries }]. `where` is "main checkout" or the worktree's folder.
export function otherCheckoutDeliveries(root) {
  const here = checkoutRoot(root);
  const main = path.resolve(mainCheckoutRoot(root));
  let tops = [];
  try { tops = allCheckouts(here); } catch {}
  return tops.filter((top) => !samePath(top, here))
    .map((top) => ({ top, where: samePath(top, main) ? 'main checkout' : top, deliveries: listDeliveries(path.join(top, DELIVERIES)) }))
    .filter((c) => c.deliveries.length);
}

// This checkout's deliveries, then those of the other checkouts, each with `where` ("here", "main checkout" or the
// worktree's folder) and `dir`, the absolute delivery folder.
export function status(root, config, now = Date.now()) {
  const here = deliveriesDir(root);
  const groups = [{ where: 'here', top: checkoutRoot(root), deliveries: listDeliveries(here) }, ...otherCheckoutDeliveries(root)];
  return groups.flatMap((g) => g.deliveries.map((d) => ({ d, where: g.where, dir: path.join(g.top, DELIVERIES, d.id) }))).map(({ d, where, dir }) => ({
    id: d.id, title: d.title, specs: d.specs, where, dir, ageDays: ageDays(d.mtime, now),
    stale: ageDays(d.mtime, now) > (config.staleDeliveryDays ?? 3),
    items: d.items, blocks: d.blocks.map((b) => ({ name: b.name, status: b.status })),
    pendingDecisions: d.pending, nextStep: d.state['Next step'] || '',
  }));
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json', 'siblings']);
  const { root, config } = loadConfig();
  const rows = status(root, config);
  let siblings = { base: null, rows: [] };
  try { siblings = siblingWork(root, config); } catch {}
  if (flags.siblings && flags.json) { console.log(JSON.stringify(siblings, null, 2)); process.exit(0); }
  if (flags.json) { console.log(JSON.stringify(rows, null, 2)); process.exit(0); }
  const planned = listItems(root, config).length;
  const sib = describeSiblings(siblings);
  if (sib.length) {
    console.log(`Other work on ${siblings.base} (whoever integrates second rebases; a file both change needs one owner):`);
    for (const l of sib) console.log(`  ${l}`);
  }
  if (!rows.length) { console.log(`No open deliveries.${planned ? ` ${planned} item(s) planned for later (backlog.mjs list).` : ''}`); process.exit(0); }
  for (const r of rows) {
    console.log(`${r.id} ${r.title} — ${r.items.done}/${r.items.total} items, ${r.ageDays}d${r.stale ? ' (stale)' : ''}${r.where === 'here' ? '' : ` (in the ${r.where === 'main checkout' ? 'main checkout' : `worktree ${r.where}`})`}`);
    for (const b of r.blocks) console.log(`  block ${b.name}: ${b.status}`);
    for (const p of r.pendingDecisions) console.log(`  decision${p.block ? ` (${p.block})` : ''}: ${p.text.replace(/\n/g, ' / ')}`);
    if (r.nextStep) console.log(`  next: ${r.nextStep}`);
  }
  if (planned) console.log(`${planned} item(s) planned for later (backlog.mjs list).`);
}
