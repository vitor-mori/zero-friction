// Spec formats the project already keeps beside zero-friction's (OpenSpec, Spec Kit, mattpocock, its own folders):
// the docs that name what changed, so a format kept beside zero-friction's is not left behind.
import fs from 'node:fs';
import path from 'node:path';
import { walk, rel } from './files.mjs';

export function otherFormats(ctx, name, g, names) {
  const { root, config, inDiff, formats } = ctx;
  const p = g.project;
  if (!names.size) return;
  for (const fm of formats) {
    const roots = { openspec: ['openspec'], speckit: ['specs', '.specify'], mattpocock: ['.scratch'], custom: fm.items?.folders || [] }[fm.format] || [];
    const cands = roots.flatMap((r) => walk(path.join(root, r), (q) => /\.md$/i.test(q)))
      .map((q) => rel(root, q))
      .filter((q) => q.toLowerCase().split('/').some((seg) => names.has(seg) || names.has(seg.replace(/\.md$/, ''))) || (() => { try { const t = fs.readFileSync(path.join(root, q), 'utf8'); return p?.path && p.path !== '.' && t.includes(p.path); } catch { return false; } })());
    const reference = (config.docsKeptAsReference || []).includes(fm.format);
    for (const q of cands.slice(0, 5)) ctx.push({ kind: `spec (${fm.format}${reference ? ', reference' : ''})`, project: name, file: q, status: inDiff.has(q) ? 'present' : 'check',
      why: inDiff.has(q) ? 'updated' : reference ? `${fm.format} is kept as reference, so the plugin does not write it: say in one line of the report that it now lags, if it does` : `the project also writes ${fm.format} docs and this one is about what changed: update it in that format, or say in one line why it stays` });
  }
}
