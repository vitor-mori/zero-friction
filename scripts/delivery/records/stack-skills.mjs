// Stack and project skills that name a changed file: the line may now be stale.
import fs from 'node:fs';
import path from 'node:path';
import { walk, rel } from './files.mjs';

export function staleSkills(ctx) {
  const { root, inDiff, code } = ctx;
  const skills = walk(path.join(root, '.claude', 'skills'), (q) => /\.md$/i.test(q)).map((q) => rel(root, q));
  for (const s of skills) {
    if (inDiff.has(s)) continue;
    let t = ''; try { t = fs.readFileSync(path.join(root, s), 'utf8'); } catch { continue; }
    const named = code.filter((f) => f.includes('/') && t.includes(f));
    if (named.length) ctx.push({ kind: 'skill', project: '(workspace)', file: s, status: 'check', why: `names ${named.slice(0, 3).join(', ')}, which changed: its line may be stale` });
  }
}
