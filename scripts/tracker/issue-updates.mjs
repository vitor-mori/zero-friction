#!/usr/bin/env node
// What the plugin does on the tracker issue a delivery works on, by event, from the config's issueUpdates.
// The setting has three layers like the others, but "auto" (write without asking) counts only when the
// project file sets it: other people read the tracker, so writing there unasked is the project's decision.
// A user or template "auto" is read as "ask".
// Also builds the comment text (the project's template or a built-in one, in the specs language) and
// records what was already posted, so a rerun or a second session does not post twice.
// Usage:
//   issue-updates.mjs policy [--event <e>] [--id <delivery>] [--json]
//   issue-updates.mjs comment --event <e> --key <KEY> [--id <delivery>] [--block <name>] [--summary "..."] [--pr <url>] [--json]
//   issue-updates.mjs record --id <delivery> --event <e> --action <a> [--block <name>]
//   issue-updates.mjs key "<url or text>"
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, originOf, deliveriesDir } from '../lib/config.mjs';

export const EVENTS = ['start', 'planned', 'implemented', 'prOpened', 'merged'];
export const MODES = ['off', 'ask', 'auto'];
const ACTION = /^(comment|link|assign|checklist|status:.+)$/;

export const DEFAULTS = {
  mode: 'ask',
  on: { start: [], planned: [], implemented: ['comment'], prOpened: ['link'], merged: [] },
  commentTemplate: '',
};

export function settingsOf(config = {}) {
  const raw = config.issueUpdates || {};
  const mode = MODES.includes(raw.mode) ? raw.mode : DEFAULTS.mode;
  const on = {};
  for (const e of EVENTS) {
    const list = Array.isArray(raw.on?.[e]) ? raw.on[e] : DEFAULTS.on[e];
    on[e] = [...new Set(list.map((a) => String(a).trim()).filter((a) => ACTION.test(a)))];
  }
  return { mode, on, commentTemplate: typeof raw.commentTemplate === 'string' ? raw.commentTemplate : '' };
}

export function hasTracker(config = {}) {
  return !!config.tracker?.kind && config.tracker.kind !== 'none';
}

// The effective policy for one event (or all). layers come from loadConfig; without them, mode is taken as set.
export function policy(config, layers, event, done = []) {
  const s = settingsOf(config);
  const notes = [];
  let mode = s.mode;
  if (!hasTracker(config)) { mode = 'off'; notes.push('no tracker in the config'); }
  else if (mode === 'auto' && layers) {
    const from = originOf(layers, 'issueUpdates.mode');
    if (from?.layer !== 'project') { mode = 'ask'; notes.push(`"auto" is set in the ${from?.layer || 'default'} layer; it counts only in the project file, so this reads as "ask"`); }
  }
  const events = event ? [event] : EVENTS;
  const out = { mode, notes, connection: config.tracker?.connection || '', kind: config.tracker?.kind || 'none', commentTemplate: s.commentTemplate, events: {} };
  for (const e of events) {
    const actions = mode === 'off' ? [] : s.on[e] || [];
    out.events[e] = actions.map((a) => ({ action: a, done: done.some((d) => d.event === e && d.action === a && !d.block) }));
  }
  return out;
}

// The issue key in a URL or text: the tracker's pattern first, then the usual URL shapes.
export function issueKeyFrom(text, pattern) {
  const s = String(text || '');
  if (pattern) { try { const m = s.match(new RegExp(pattern)); if (m) return m[0]; } catch { /* bad pattern: fall through */ } }
  const jira = s.match(/\/browse\/([A-Z][A-Z0-9]+-\d+)/) || s.match(/selectedIssue=([A-Z][A-Z0-9]+-\d+)/);
  if (jira) return jira[1];
  const gh = s.match(/github\.com\/([^/\s]+\/[^/\s]+)\/issues\/(\d+)/);
  if (gh) return `${gh[1]}#${gh[2]}`;
  const lin = s.match(/linear\.app\/[^/\s]+\/issue\/([A-Z][A-Z0-9]+-\d+)/);
  if (lin) return lin[1];
  const bare = s.match(/\b[A-Z][A-Z0-9]+-\d+\b/);
  return bare ? bare[0] : null;
}

const recordFile = (root, id) => path.join(deliveriesDir(root), id, 'issue-updates.json');

export function readRecord(root, id) {
  if (!id) return [];
  try { return JSON.parse(fs.readFileSync(recordFile(root, id), 'utf8')); } catch { return []; }
}

export function addRecord(root, id, entry) {
  const dir = path.join(deliveriesDir(root), id);
  if (!fs.existsSync(dir)) throw new Error(`No delivery folder ${path.relative(root, dir)}.`);
  const list = readRecord(root, id);
  if (!list.some((d) => d.event === entry.event && d.action === entry.action && (d.block || '') === (entry.block || ''))) list.push({ ...entry, at: new Date().toISOString() });
  fs.writeFileSync(recordFile(root, id), JSON.stringify(list, null, 2) + '\n');
  return list;
}

// Facts from the delivery plan: title, specs, done items (all, or one block's).
export function planFacts(root, id, block) {
  const file = id ? path.join(deliveriesDir(root), id, 'plan.md') : '';
  if (!file || !fs.existsSync(file)) return { title: '', specs: [], items: [], branch: id ? `delivery/${id}` : '' };
  const text = fs.readFileSync(file, 'utf8');
  const title = (text.match(/^#\s+\S+\s+(.*)$/m) || [])[1] || '';
  const specs = ((text.match(/^Specs:\s*(.*)$/m) || [])[1] || '').split(',').map((s) => s.trim()).filter((s) => s && !s.startsWith('{{'));
  const items = []; let current = '';
  for (const line of text.split(/\r?\n/)) {
    const h = line.match(/^###\s+(.+)$/); if (h) { current = h[1].trim(); continue; }
    const it = line.match(/^\s*- \[x\]\s+(.*?)(\s*\(check:.*\))?\s*$/i);
    if (it && (!block || current === block)) items.push(it[1]);
  }
  return { title, specs, items, branch: `delivery/${id}` };
}

const LABELS = {
  en: { start: 'Started', planned: 'Plan', implemented: 'Implemented', prOpened: 'Pull request opened', merged: 'Delivered', specs: 'Specs', pr: 'PR', branch: 'Branch' },
  pt: { start: 'Em andamento', planned: 'Plano', implemented: 'Implementado', prOpened: 'Pull request aberto', merged: 'Entregue', specs: 'Specs', pr: 'PR', branch: 'Branch' },
};
export const labelsFor = (lang) => LABELS[String(lang || 'en').slice(0, 2).toLowerCase()] || LABELS.en;

export function buildComment({ event, key = '', title = '', summary = '', items = [], specs = [], pr = '', branch = '', block = '', lang, template }) {
  const values = { key, event, title, summary, items: items.map((i) => `- ${i}`).join('\n'), specs: specs.join(', '), pr, branch, block };
  if (template) return template.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in values ? values[k] : m)).trim() + '\n';
  const L = labelsFor(lang);
  const head = `**${L[event] || event}**${block ? ` (${block})` : ''}`;
  const out = [head];
  if (summary) out.push('', summary);
  if (items.length) out.push('', values.items);
  const tail = [];
  if (specs.length) tail.push(`${L.specs}: ${values.specs}`);
  if (pr) tail.push(`${L.pr}: ${pr}`);
  else if (branch && event !== 'start') tail.push(`${L.branch}: ${branch}`);
  if (tail.length) out.push('', ...tail);
  return out.join('\n') + '\n';
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const cmd = _[0];
  const usage = () => { console.error('Usage: issue-updates.mjs policy [--event e] [--id delivery] [--json] | comment --event e --key KEY [--id delivery] [--block b] [--summary s] [--pr url] [--json] | record --id delivery --event e --action a [--block b] | key "<url or text>"'); process.exit(2); };
  const str = (v) => (typeof v === 'string' ? v : '');
  const { root, config, layers } = loadConfig();
  if (flags.event !== undefined && !EVENTS.includes(flags.event)) { console.error(`Unknown event "${flags.event}"; one of ${EVENTS.join(', ')}.`); process.exit(2); }
  if (cmd === 'policy') {
    const p = policy(config, layers, str(flags.event) || undefined, readRecord(root, str(flags.id)));
    if (flags.json) { console.log(JSON.stringify(p, null, 2)); process.exit(0); }
    console.log(`mode: ${p.mode}${p.connection ? ` (${p.kind} via ${p.connection})` : ''}`);
    for (const n of p.notes) console.log(`note: ${n}`);
    for (const [e, acts] of Object.entries(p.events)) console.log(`${e}: ${acts.length ? acts.map((a) => a.action + (a.done ? ' (done)' : '')).join(', ') : '-'}`);
  } else if (cmd === 'comment') {
    if (!flags.event || !str(flags.key)) usage();
    const id = str(flags.id); const block = str(flags.block);
    const facts = planFacts(root, id, block);
    const tplFile = settingsOf(config).commentTemplate;
    const template = tplFile && fs.existsSync(path.resolve(root, tplFile)) ? fs.readFileSync(path.resolve(root, tplFile), 'utf8') : '';
    const text = buildComment({ event: flags.event, key: str(flags.key), summary: str(flags.summary), pr: str(flags.pr), block, lang: config.languages?.specs, template, ...facts });
    if (flags.json) console.log(JSON.stringify({ key: str(flags.key), event: flags.event, text, ...facts }, null, 2));
    else process.stdout.write(text);
  } else if (cmd === 'record') {
    if (!str(flags.id) || !flags.event || !str(flags.action) || !ACTION.test(str(flags.action))) usage();
    try { addRecord(root, str(flags.id), { event: flags.event, action: str(flags.action), block: str(flags.block) || undefined }); }
    catch (e) { console.error(e.message); process.exit(1); }
    console.log(`recorded ${flags.event} ${flags.action}${flags.block ? ` (${flags.block})` : ''}`);
  } else if (cmd === 'key') {
    const k = issueKeyFrom(_.slice(1).join(' '), config.tracker?.issuePattern);
    if (!k) { console.error('No issue key found.'); process.exit(1); }
    console.log(k);
  } else usage();
}
