// Reads and writes delivery folders: plan.md plus one <block>.md per block.
import fs from 'node:fs';
import path from 'node:path';
import { linkedWorktrees } from './worktree-paths.mjs';

const FIELDS = ['Status', 'Summary', 'Pending decisions', 'Next step', 'Files', 'Public API changed'];

// Parses "Key: value" lines; a value can continue on following lines until the next known key or heading.
export function parseFields(text, keys = FIELDS) {
  const out = {};
  let current = null;
  for (const line of text.split('\n')) {
    const m = line.match(/^([A-Z][A-Za-z ]+):\s*(.*)$/);
    if (m && keys.includes(m[1])) { current = m[1]; out[current] = m[2].trim(); continue; }
    if (/^#/.test(line)) { current = null; continue; }
    if (current && line.trim()) out[current] = (out[current] ? out[current] + '\n' : '') + line.trim();
  }
  return out;
}

export function hasPending(value) {
  const v = (value || '').trim().toLowerCase();
  return !!v && !['none', 'no', '-', 'nenhuma', 'nenhum', 'n/a'].includes(v);
}

export function readBlock(file) {
  const text = fs.readFileSync(file, 'utf8');
  const name = (text.match(/^# Block:\s*(.+)$/m) || [])[1]?.trim() || path.basename(file, '.md');
  const f = parseFields(text);
  return {
    name,
    file,
    status: (f['Status'] || 'pending').toLowerCase(),
    summary: f['Summary'] || '',
    pendingDecisions: hasPending(f['Pending decisions']) ? f['Pending decisions'] : '',
    nextStep: f['Next step'] || '',
    files: (f['Files'] || '').split(',').map((s) => s.trim()).filter((s) => s && s.toLowerCase() !== 'none'),
    publicApiChanged: /^yes/i.test(f['Public API changed'] || ''),
    publicApi: f['Public API changed'] || 'no',
  };
}

// An implementer isolated in a worktree may write only inside it, so it records its block file at the same
// relative path there. Copies those files into the main checkout's delivery folder when they say more:
// the main copy is missing or still pending, or the worktree copy is newer. plan.md is never taken.
// Worktrees are the ones git lists (wherever worktree.dir put them) plus the folders under .claude/worktrees.
export function pullBlocksFromWorktrees(root, dir) {
  const legacy = path.join(root, '.claude', 'worktrees');
  const places = new Set(linkedWorktrees(root));
  if (fs.existsSync(legacy)) for (const d of fs.readdirSync(legacy)) places.add(path.join(legacy, d));
  const rel = path.relative(root, dir);
  const pulled = [];
  for (const place of places) {
    const wt = path.basename(place);
    const src = path.join(place, rel);
    if (!fs.existsSync(src)) continue;
    for (const f of fs.readdirSync(src).filter((n) => n.endsWith('.md') && n !== 'plan.md')) {
      const from = path.join(src, f); const to = path.join(dir, f);
      const theirs = readBlock(from);
      if (theirs.status === 'pending') continue;
      const ours = fs.existsSync(to) ? readBlock(to) : null;
      if (ours && ours.status !== 'pending' && fs.statSync(to).mtimeMs >= fs.statSync(from).mtimeMs) continue;
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(from, to);
      pulled.push(`${wt}/${f}`);
    }
  }
  return pulled;
}

export function readDelivery(dir) {
  const planFile = path.join(dir, 'plan.md');
  const id = path.basename(dir);
  const plan = fs.existsSync(planFile) ? fs.readFileSync(planFile, 'utf8') : '';
  const heading = (plan.match(/^# (.+)$/m) || [])[1] || id;
  const title = heading.startsWith(id) ? heading.slice(id.length).trim() : heading.trim();
  const specs = ((plan.match(/^Specs:\s*(.+)$/m) || [])[1] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const reason = ((plan.match(/^Reason:[ \t]*(.*)$/m) || [])[1] || '').trim();
  const done = (plan.match(/^\s*- \[x\]/gim) || []).length;
  const open = (plan.match(/^\s*- \[ \]/gm) || []).length;
  const stateIdx = plan.search(/^## State/m);
  const state = parseFields(stateIdx >= 0 ? plan.slice(stateIdx) : '');
  const blocks = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'plan.md').sort().map((f) => readBlock(path.join(dir, f)))
    : [];
  const pending = [];
  // Block files are the source; the plan's State repeats them after merge-block-states,
  // so it counts only when no block file has a pending decision.
  for (const b of blocks) if (b.pendingDecisions) pending.push({ block: b.name, text: b.pendingDecisions });
  if (!pending.length && hasPending(state['Pending decisions'])) pending.push({ block: null, text: state['Pending decisions'] });
  let mtime = 0;
  for (const f of [planFile, ...blocks.map((b) => b.file)]) if (fs.existsSync(f)) mtime = Math.max(mtime, fs.statSync(f).mtimeMs);
  return { id, dir, title, specs, reason, items: { done, open, total: done + open }, state, blocks, pending, mtime };
}

export function listDeliveries(root) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(root, d.name, 'plan.md')))
    .map((d) => readDelivery(path.join(root, d.name)))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function ageDays(mtime, now = Date.now()) { return Math.floor((now - mtime) / 86400000); }

export function validId(id) { return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id || ''); }
