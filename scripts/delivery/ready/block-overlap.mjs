// Blocks of a plan that may run in parallel (no dependency path between them, through `Depends on:`) and whose `Files:`
// globs reach the same file: they conflict at merge time (assemble-delivery.mjs stops on it), which costs more than
// running them in order. planning-deliveries once had the session compare the globs of every pair by hand.
// Two globs overlap when a file of the repository matches both, or when a sample path of one (its wildcards filled
// in) matches the other: `libs/ui/**` and `libs/ui/src/select/*.ts` overlap before the select folder exists.
import fs from 'node:fs';
import path from 'node:path';
import { tryGit } from '../../lib/run.mjs';
import { lf } from '../../lib/delivery.mjs';
import { globsName } from '../ready.mjs';

// A comma-separated list, commas inside braces kept (`libs/{a,b}/**`).
function splitList(text) {
  const out = []; let depth = 0; let cur = '';
  for (const ch of `${text},`) {
    if (ch === '{') depth++; else if (ch === '}') depth--;
    if (ch === ',' && depth <= 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  return out.map((g) => g.trim().replace(/^[`'"]+|[`'"]+$/g, '').replace(/^\.\//, '').trim())
    .filter((g) => g && !/^(none|nenhum|nenhuma|-|n\/a)$/i.test(g) && !g.includes('{{') && !/\s/.test(g));
}

// The blocks of plan.md's "## Blocks" section: [{ name, files: [globs], dependsOn: [names] }].
export function planBlocks(plan) {
  const text = lf(String(plan || ''));
  const m = /^## Blocks[^\n]*\n([\s\S]*?)(?=^## (?!#)|(?![\s\S]))/m.exec(text);
  if (!m) return [];
  const out = [];
  for (const part of m[1].split(/^### /m).slice(1)) {
    const name = part.split('\n')[0].trim();
    const field = (re) => [...part.matchAll(re)].map((x) => x[1]).join(',');
    const files = splitList(field(/^\s*[-*]?\s*(?:\*\*)?Files(?::(?:\*\*)?|\*\*:)[ \t]*(.+)$/gm));
    // Block names, with what may follow one in words ("c (after the tokens)") left out.
    const dependsOn = field(/^\s*[-*]?\s*(?:\*\*)?Depends on(?::(?:\*\*)?|\*\*:)[ \t]*(.+)$/gim).split(',')
      .map((d) => d.replace(/\(.*?\)/g, '').trim().replace(/^[`'"]+|[`'"]+$/g, '').split(/\s+/)[0]).filter((d) => d && !/^(none|nenhum|nenhuma|-|n\/a)$/i.test(d));
    if (name) out.push({ name, files, dependsOn });
  }
  return out;
}

// A path that `glob` names: its wildcards filled with one segment, the first alternative of each brace.
export function samplePath(glob) {
  let g = String(glob);
  while (/\{[^{}]*\}/.test(g)) g = g.replace(/\{([^{},]*)(?:,[^{}]*)?\}/, '$1');
  return g.replace(/\*\*\/?/g, 'zf-x/').replace(/\*/g, 'zf-x').replace(/\?/g, 'x').replace(/\/+$/, '/zf-x').replace(/\/\//g, '/');
}

// A file that both globs name, or a sample path one names and the other matches; null when none.
export function globsOverlap(a, b, files = []) {
  const both = files.find((f) => globsName([a], f) && globsName([b], f));
  if (both) return both;
  for (const [x, y] of [[a, b], [b, a]]) {
    const s = samplePath(x);
    if (globsName([x], s) && globsName([y], s)) return s.replace(/zf-x/g, '*');
  }
  return null;
}

// Whether `a` can reach `b` through Depends on (either way means they run in order).
function ordered(blocks, a, b) {
  const by = new Map(blocks.map((x) => [x.name, x]));
  const reaches = (from, to, seen = new Set()) => {
    if (seen.has(from)) return false;
    seen.add(from);
    return (by.get(from)?.dependsOn || []).some((d) => d === to || reaches(d, to, seen));
  };
  return reaches(a, b) || reaches(b, a);
}

// [{ a, b, globs: [ga, gb], file }] for each pair of blocks that may run in parallel and whose Files overlap.
export function blockOverlaps(plan, files = []) {
  const blocks = planBlocks(plan);
  const out = [];
  for (let i = 0; i < blocks.length; i++) for (let j = i + 1; j < blocks.length; j++) {
    const a = blocks[i]; const b = blocks[j];
    if (ordered(blocks, a.name, b.name)) continue;
    let hit = null;
    for (const ga of a.files) { for (const gb of b.files) { const f = globsOverlap(ga, gb, files); if (f) { hit = { globs: [ga, gb], file: f }; break; } } if (hit) break; }
    if (hit) out.push({ a: a.name, b: b.name, ...hit });
  }
  return out;
}

// The same, read from a delivery folder and the repository's files (tracked and untracked, not ignored).
export function deliveryOverlaps(root, dir) {
  let plan = '';
  try { plan = fs.readFileSync(path.join(dir, 'plan.md'), 'utf8'); } catch { return []; }
  const files = (tryGit(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], root) || '').split('\0').filter(Boolean);
  return blockOverlaps(plan, files);
}

export const describeOverlap = (o) => `blocks ${o.a} and ${o.b} can run in parallel but both reach ${o.file} (${o.globs[0]} / ${o.globs[1]})`;
