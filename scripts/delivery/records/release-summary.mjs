// The release summary (RELEASE-SUMMARY.md) follows the migration buffer (CHANGES.md) entry by entry, not only at
// release: the consumer-facing entries a change adds to a buffer that the summary next to it does not mention yet.
import fs from 'node:fs';
import path from 'node:path';
import { configFor } from '../../lib/config.mjs';
import { matches } from '../../lib/glob.mjs';
import { linesAdded } from '../../lib/diff/lines.mjs';
import { norm, untrackedOf } from './files.mjs';

// An entry marked internal (`<!-- internal -->`, `(internal)` or `[internal]`) needs no summary line. An entry counts
// as covered when the summary names one of its code names (`NavService`, `time-picker`) or two of its longer words.
// Six entries once reached CHANGES.md and never the summary.
const INTERNAL = /<!--\s*internal\s*-->|\(internal\)|\[internal\]/i;
export function addedEntries(root, start, file) {
  const lines = untrackedOf(root, [file]).has(file) ? (fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), 'utf8').split('\n') : [])
    : linesAdded(root, start, file);
  return lines.map((l) => l.match(/^\s*[-*]\s+(.+)$/)?.[1]?.trim()).filter((t) => t && !INTERNAL.test(t));
}
export function summaryCovers(summary, entry) {
  const text = summary.toLowerCase();
  const codes = [...entry.matchAll(/`([^`]+)`/g)].map((m) => m[1]).concat(entry.match(/\b[A-Za-z]+(?:[A-Z][a-z]+|[-_][a-z]+)+\b/g) || []);
  if (codes.some((c) => text.includes(c.toLowerCase()))) return true;
  const words = [...new Set((entry.replace(/`[^`]*`/g, ' ').toLowerCase().match(/[\p{L}]{6,}/gu) || []))];
  return words.filter((w) => text.includes(w)).length >= 2;
}
export function summaryGaps(root, start, buffer, summary) {
  const entries = addedEntries(root, start, buffer);
  const text = fs.existsSync(path.join(root, summary)) ? fs.readFileSync(path.join(root, summary), 'utf8') : '';
  return { entries, missing: entries.filter((e) => !summaryCovers(text, e)) };
}

// One item per migration buffer the change edits that has a summary beside it (or at the root) and new entries.
export function bufferSummaries(ctx) {
  const { root, config, start, inDiff, buffers } = ctx;
  for (const bf of buffers.filter((x) => x.buffer).map((x) => norm(x.file)).filter((f) => inDiff.has(f))) {
    const dir = bf.includes('/') ? bf.split('/').slice(0, -1).join('/') : '';
    const summary = [dir && `${dir}/RELEASE-SUMMARY.md`, 'RELEASE-SUMMARY.md'].filter(Boolean).find((f) => fs.existsSync(path.join(root, f)));
    if (!summary) continue;
    const { entries, missing } = summaryGaps(root, start, bf, summary);
    if (!entries.length) continue;
    const project = configFor(config, bf, matches, root).project?.name || '(workspace)';
    ctx.push({ kind: 'release summary', project, file: summary, status: missing.length ? 'missing' : 'present',
      why: missing.length ? `${missing.length} of the ${entries.length} new ${bf} entries are not in it: ${missing.slice(0, 3).map((e) => `"${e.slice(0, 60)}"`).join('; ')}${missing.length > 3 ? '; …' : ''}. Add each to the summary in words for people, or mark the entry <!-- internal --> when consumers do not see it (writing-changelogs)` : `covers the ${entries.length} new ${bf} entries` });
  }
}
