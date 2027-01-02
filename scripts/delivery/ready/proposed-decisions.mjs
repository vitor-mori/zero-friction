// Decision records still `Status: proposed` that a delivery leans on: linked from a spec it edits or lists on its Specs
// line, named on its Decisions line, or edited by it. A choice the session made while working is recorded as proposed (recording-decisions, "Who
// decided"), and only the person can turn it into a rule, so each one is a person item before the delivery closes. A
// plan's "Decided:" line that names the record (kept proposed, or confirmed while the file still waits) answers it.
import fs from 'node:fs';
import path from 'node:path';
import { linkTargets, decisionDirs } from '../records/decision-links.mjs';

// The Status line of a decision record, in the words the templates and the common ADR formats use.
const PROPOSED = /^\s*(?:[-*]\s*)?(?:\*\*)?(?:Status|Estado|Situação)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(proposed|proposto|proposta|draft|rascunho|to confirm|a confirmar)\b/im;
export const isProposed = (text) => PROPOSED.test(String(text || ''));

const read = (root, f) => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch { return null; } };

// [{ adr, from }]: each proposed record and the spec (or 'the change') that leans on it.
export function proposedDecisions(root, config, { files = [], subjects = [], plan = '' } = {}) {
  const specsDir = String(config.paths?.specs || 'docs/specs').replace(/\\/g, '/').replace(/\/+$/, '');
  const dirs = decisionDirs(config);
  const isAdr = (f) => /\.md$/i.test(f) && !/(^|\/)(README|index|template)\.md$/i.test(f) && dirs.some((d) => f.startsWith(`${d}/`));
  const specs = new Set(files.filter((f) => f.startsWith(`${specsDir}/`) && /(^|\/)spec\.md$/.test(f)));
  for (const s of subjects) specs.add(`${specsDir}/${String(s).replace(/\/+$/, '')}/spec.md`);
  const found = new Map();
  for (const f of files.filter(isAdr)) found.set(f, 'the change');
  // The plan's Decisions line names the records the delivery adds or changes, by file name.
  const listed = ((String(plan).match(/^Decisions:\s*(.+)$/m) || [])[1] || '').split(',').map((x) => x.trim().replace(/^`|`$/g, '')).filter((x) => x && !/^(none|nenhum|nenhuma|-)$/i.test(x));
  for (const n of listed) for (const d of dirs) {
    const f = n.includes('/') ? n : `${d}/${n.replace(/\.md$/i, '')}.md`;
    if (isAdr(f) && read(root, f) !== null && !found.has(f)) found.set(f, 'the plan');
  }
  for (const s of specs) {
    const text = read(root, s);
    if (text === null) continue;
    for (const t of linkTargets(text, s)) if (isAdr(t) && !found.has(t)) found.set(t, s);
  }
  const decided = [...String(plan).matchAll(/^\s*[-*]?\s*Decided:.*$/gim)].map((m) => m[0]);
  const out = [];
  for (const [adr, from] of found) {
    const text = read(root, adr);
    if (!isProposed(text)) continue;
    // "Kept proposed: <who>, <date>" in the record is an answer given once, for every later delivery.
    if (/^\s*[-*]?\s*Kept proposed:/im.test(text)) continue;
    const name = path.posix.basename(adr, '.md');
    if (decided.some((l) => l.includes(name) || l.includes(path.posix.basename(adr)))) continue;
    out.push({ adr, from });
  }
  return out;
}
