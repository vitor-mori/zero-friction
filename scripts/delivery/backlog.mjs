#!/usr/bin/env node
// Work planned for later: one file per item in paths.backlog (default docs/backlog/<id>.md), committed with
// the docs, so a plan or an older plan found in a migration can wait without an open delivery, an issue or code.
// An item is not an open delivery: the session start does not call it stale. `start` opens the delivery from
// it, and close-plan deletes the item in the same PR that does the work.
// Usage:
//   backlog.mjs add <id> "<title>" [--issue KEY] [--specs a/b,c/d] [--reason "..."] [--origin "..."] [--from <file or open delivery id>] [--park]
//   backlog.mjs list [--json]
//   backlog.mjs link <id> <KEY>
//   backlog.mjs start <id> [--blocks a,b]
//   backlog.mjs drop <id>
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { loadConfig, deliveryDir, checkoutRoot, PLUGIN_ROOT } from '../lib/config.mjs';
import { validId } from '../lib/delivery.mjs';
import { initDelivery } from './init-delivery.mjs';
import { relPosix, tryGit } from '../lib/run.mjs';

// Items are committed, so they are read and written in the checkout the session works in (its branch's copy).
export const backlogDir = (root, config) => path.join(checkoutRoot(root), config.paths?.backlog || 'docs/backlog');
const itemFile = (root, config, id) => path.join(backlogDir(root, config), `${id}.md`);
const today = () => new Date().toISOString().slice(0, 10);

export function parseItem(text, file = '') {
  const line = (k) => (text.match(new RegExp(`^${k}:\\s*(.*)$`, 'm')) || [])[1]?.trim() || '';
  const head = text.match(/^#\s+(\S+)\s*(.*)$/m) || [];
  const issue = line('Issue');
  return {
    id: head[1] || path.basename(file, '.md'), title: (head[2] || '').trim(),
    issue: issue && issue !== '-' && !issue.startsWith('{{') ? issue : '',
    specs: line('Specs').split(',').map((s) => s.trim()).filter((s) => s && !s.startsWith('{{')),
    reason: line('Reason').startsWith('{{') ? '' : line('Reason'), origin: line('Origin'), added: line('Added'),
    items: { open: (text.match(/^\s*- \[ \]/gm) || []).length, done: (text.match(/^\s*- \[x\]/gim) || []).length },
    questions: ((text.split(/^## Open questions\s*$/m)[1] || '').split(/^## /m)[0].match(/^- (?!\{\{).+$/gm) || []).length,
  };
}

export function listItems(root, config) {
  const dir = backlogDir(root, config);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md')
    .map((f) => ({ file: relPosix(root, path.join(dir, f)), ...parseItem(fs.readFileSync(path.join(dir, f), 'utf8'), f) }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function addItem(root, config, id, title, { issue = '', specs = [], reason = '', origin = '', from = '', park = false, date = today() } = {}) {
  if (!validId(id)) throw new Error(`Invalid id "${id}": use letters, digits, dot, dash or underscore.`);
  const file = itemFile(root, config, id);
  if (fs.existsSync(file)) throw new Error(`${relPosix(root, file)} already exists.`);
  let tpl = fs.readFileSync(path.join(PLUGIN_ROOT, 'scripts', 'delivery', 'templates', 'backlog.md'), 'utf8').replace(/\r\n/g, '\n');
  let body = '';
  let parkDir = '';
  if (from) {
    const asDelivery = deliveryDir(root, from);
    const src = fs.existsSync(path.join(asDelivery, 'plan.md')) ? path.join(asDelivery, 'plan.md') : path.resolve(root, from);
    if (!fs.existsSync(src)) throw new Error(`Nothing to copy from: ${from} is neither an open delivery nor a file.`);
    if (src.endsWith('plan.md') && src.startsWith(asDelivery)) parkDir = asDelivery;
    body = fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n').replace(/^# .*\n/, '').trim();
    origin ||= parkDir ? `parked open delivery ${from}` : `plan in ${relPosix(root, src)}`;
  }
  const text = tpl.replace('{{ID}}', id).replace('{{Title}}', title)
    .replace(/\{\{issue key[^}]*\}\}/, issue || '-')
    .replace('{{area/subject, area/subject}}', specs.join(', '))
    .replace(/\{\{why the change[^}]*\}\}/, reason)
    .replace(/\{\{where this came from[^}]*\}\}/, origin || 'request')
    .replace('{{date}}', date)
    .replace(/^- \[ \] \{\{item\}\}.*$/m, body ? '' : '- [ ] ')
    .replace(/^- \{\{decision[^}]*\}\}$/m, '').replace(/^- \{\{question[^}]*\}\}$/m, '')
    .replace(/\n{3,}/g, '\n\n').trimEnd() + (body ? `\n\n## Plan as it was written\n\n${body}\n` : '\n');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (park && parkDir) fs.rmSync(parkDir, { recursive: true, force: true });
  return { file: relPosix(root, file), parked: park && !!parkDir };
}

export function linkItem(root, config, id, key) {
  const file = itemFile(root, config, id);
  if (!fs.existsSync(file)) throw new Error(`No backlog item ${id}.`);
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, /^Issue:.*$/m.test(text) ? text.replace(/^Issue:.*$/m, `Issue: ${key}`) : text.replace(/^(# .*\n)/, `$1\nIssue: ${key}\n`));
  return relPosix(root, file);
}

// Opens the delivery: id is the issue key when the item has one. The plan points back to the item, so
// planning reads it and close-plan deletes it in the same PR.
export function startItem(root, config, id, blocks = []) {
  const file = itemFile(root, config, id);
  if (!fs.existsSync(file)) throw new Error(`No backlog item ${id}.`);
  const item = parseItem(fs.readFileSync(file, 'utf8'), file);
  const deliveryId = item.issue && validId(item.issue) ? item.issue : id;
  const dir = initDelivery(root, config, deliveryId, item.title, item.specs, blocks, item.reason);
  const plan = path.join(dir, 'plan.md');
  const rel = relPosix(checkoutRoot(root), file);
  fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace(/^(Reason:.*)$/m, `$1\nBacklog: ${rel}`));
  return { delivery: deliveryId, dir: relPosix(root, dir), item: rel };
}

export function dropItem(root, config, id) {
  const file = itemFile(root, config, id);
  if (!fs.existsSync(file)) throw new Error(`No backlog item ${id}.`);
  const rel = path.relative(root, file);
  if (tryGit(['ls-files', '--', rel], root)) tryGit(['rm', '-q', '--', rel], root);
  fs.rmSync(file, { force: true });
  return relPosix(root, file);
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'park']);
  const { root, config } = loadConfig();
  const str = (v) => (typeof v === 'string' ? v : '');
  const usage = () => { console.error('Usage: backlog.mjs add <id> "<title>" [--issue K] [--specs a,b] [--reason r] [--origin o] [--from f] [--park] | list [--json] | link <id> <KEY> | start <id> [--blocks a,b] | drop <id>'); process.exit(2); };
  try {
    if (_[0] === 'add') {
      if (!_[1]) usage();
      const r = addItem(root, config, _[1], _[2] || '', { issue: str(flags.issue), specs: list(flags.specs), reason: str(flags.reason), origin: str(flags.origin), from: str(flags.from), park: !!flags.park });
      console.log(`${r.file}${r.parked ? ' (the open delivery was removed)' : ''}`);
    } else if (_[0] === 'list') {
      const items = listItems(root, config);
      if (flags.json) console.log(JSON.stringify(items, null, 2));
      else if (!items.length) console.log('Nothing planned for later.');
      else for (const i of items) console.log(`${i.id} ${i.title} — ${i.issue || 'no issue'}${i.specs.length ? `, specs ${i.specs.join(', ')}` : ''}, ${i.items.open} item(s)${i.questions ? `, ${i.questions} open question(s)` : ''}${i.added ? `, added ${i.added}` : ''}`);
    } else if (_[0] === 'link') {
      if (!_[1] || !_[2]) usage();
      console.log(linkItem(root, config, _[1], _[2]));
    } else if (_[0] === 'start') {
      if (!_[1]) usage();
      const r = startItem(root, config, _[1], list(flags.blocks));
      console.log(`${r.dir} (from ${r.item}; close-plan deletes the item with the delivery)`);
    } else if (_[0] === 'drop') {
      if (!_[1]) usage();
      console.log(`removed ${dropItem(root, config, _[1])}`);
    } else usage();
  } catch (e) { console.error(e.message); process.exit(1); }
}
