// A tool or workspace decision: workspace-wide files, or executors, builders and dependencies the change swaps, and
// whether a decision record covers it.
import fs from 'node:fs';
import path from 'node:path';
import { linesAdded, linesRemoved } from '../../lib/diff/lines.mjs';
import { walk, rel, WORKSPACE } from './files.mjs';

// What a tool or workspace decision is about: executors, builders and dependencies the change adds or removes.
function decisionTerms(root, start, files) {
  const terms = new Set();
  for (const f of files) {
    if (!/(^|\/)(project|angular|workspace)\.json$|(^|\/)package\.json$|^nx\.json$/.test(f)) continue;
    for (const l of [...linesAdded(root, start, f), ...linesRemoved(root, start, f)]) {
      const ex = /"(executor|builder)"\s*:\s*"([^"]+)"/.exec(l);
      if (ex) terms.add(ex[2]);
      const dep = /^\s*"(@?[\w.-]+(?:\/[\w.-]+)?)"\s*:\s*"[\^~]?\d/.exec(l);
      if (dep && f === 'package.json') terms.add(dep[1]);
    }
  }
  return [...terms];
}

export function decisionRecord(ctx) {
  const { root, start, files, inDiff, decisions } = ctx;
  const ws = files.filter((f) => WORKSPACE.test(f));
  const terms = decisionTerms(root, start, files);
  if (!ws.length && !terms.length) return;
  const adrs = walk(path.join(root, decisions), (q) => /\.md$/i.test(q)).map((q) => rel(root, q));
  const added = adrs.filter((a) => inDiff.has(a));
  const hits = adrs.filter((a) => { try { const t = fs.readFileSync(path.join(root, a), 'utf8'); return terms.some((x) => t.includes(x)); } catch { return false; } });
  const status = added.length || hits.length ? 'present' : (terms.length ? 'missing' : 'check');
  ctx.push({ kind: 'decision record', project: '(workspace)', file: added[0] || hits[0] || `${decisions}/NNNN-<title>.md`, status,
    why: status === 'present' ? (added.length ? 'decision record added' : `an existing record names ${terms.filter((x) => hits.some((h) => fs.readFileSync(path.join(root, h), 'utf8').includes(x))).join(', ')}`)
      : terms.length ? `the change swaps or adds ${terms.slice(0, 4).join(', ')}: a decision record when other projects follow or it sets a workspace convention (recording-decisions); the version stays in package.json`
      : `workspace-wide file(s) changed (${ws.slice(0, 3).join(', ')}): a record only if this sets a convention (recording-decisions)` });
}
