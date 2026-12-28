// What a project's specs do not cover yet: a changed component with no spec at all, and inputs or properties the
// change adds that the subject's spec does not name.
import fs from 'node:fs';
import path from 'node:path';
import { evidenceSettings, visualFiles } from '../../lib/evidence.mjs';
import { linesAdded } from '../../lib/diff/lines.mjs';
import { TEST } from './files.mjs';

// Inputs and properties a component file adds (Angular @Input/@Output and signal input/output/model, Lit @property,
// Vue defineProps keys, Svelte export let), for the check that the spec names each.
const PROP_PATTERNS = [
  /@(?:Input|Output)\([^)]*\)\s*(?:set\s+)?(\w+)/, /^\s*(?:readonly\s+)?(\w+)\s*=\s*(?:input|output|model)(?:\.required)?\s*[<(]/,
  /@property\([^)]*\)\s*(?:declare\s+|accessor\s+)?(\w+)/, /^\s*export\s+let\s+(\w+)/,
];
export function addedProps(lines) {
  const out = new Set();
  for (const l of lines) for (const rx of PROP_PATTERNS) { const m = l.match(rx); if (m && m[1] && m[1].length > 2) out.add(m[1]); }
  return [...out];
}

export function specCoverage(ctx, name, g, specs) {
  const { root, start, config, specsDir } = ctx;
  // A component changed with no spec at all: name it, so the person decides whether the subject gets one.
  const ui = visualFiles(g.files, evidenceSettings(config)).filter((f) => !TEST.test(f) && !/\.(css|scss|sass|less|svg)$/.test(f));
  if (!specs.length && ui.length) {
    const subject = ui[0].split('/').slice(-2, -1)[0] || ui[0].split('/').pop().split('.')[0];
    ctx.push({ kind: 'spec', project: name, file: `${specsDir}/<area>/${subject}/spec.md`, status: 'check',
      why: `no spec found for ${ui.slice(0, 3).join(', ')}${ui.length > 3 ? ', …' : ''}: write one when the subject has behavior or API people rely on (writing-specs), or say in the report why it needs none` });
  }
  // Inputs or properties the change adds that the subject's spec does not name yet, per spec: the one whose subject
  // folder names the changed file, else every spec of the project.
  if (!specs.length) return;
  const unnamedBySpec = new Map();
  for (const f of g.files.filter((x) => /\.(ts|tsx|js|jsx|vue|svelte)$/.test(x) && !TEST.test(x))) {
    const props = addedProps(linesAdded(root, start, f));
    if (!props.length) continue;
    const segs = new Set([...f.split('/').slice(0, -1), f.split('/').pop().split('.')[0]]);
    const own = specs.filter((x) => segs.has(x.split('/').slice(-2, -1)[0]));
    const list = own.length ? own : specs;
    const text = list.map((x) => { try { return fs.readFileSync(path.join(root, x), 'utf8'); } catch { return ''; } }).join('\n');
    for (const p of props.filter((x) => !text.includes(x))) { const k = list[0]; if (!unnamedBySpec.has(k)) unnamedBySpec.set(k, new Set()); unnamedBySpec.get(k).add(p); }
  }
  for (const [spec, set] of unnamedBySpec) {
    const unnamed = [...set];
    ctx.push({ kind: 'spec property', project: name, file: spec, status: 'check', why: `new input(s) or propert(ies) the spec does not name: ${unnamed.slice(0, 6).join(', ')}${unnamed.length > 6 ? ', …' : ''}: describe each in the spec's API section, or say why it is internal` });
  }
}
