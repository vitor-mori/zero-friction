// The next free number of a decision record folder: one above the highest NNNN- file name in the folder, in the
// working tree and on every local branch (a parallel delivery's ADR, committed in its worktree, holds its number
// too), padded to the folder's width (four digits when it is empty). Numbers used twice are listed: a duplicate makes
// links ambiguous. recording-decisions once did highest + 1 by hand.
import fs from 'node:fs';
import path from 'node:path';
import { tryGit } from '../../lib/run.mjs';

const NUM = /^(\d{3,6})[-_]/;

export function nextAdrNumber(root, dir, { branches = true, maxBranches = 50 } = {}) {
  const folder = String(dir).replace(/\\/g, '/').replace(/\/+$/, '');
  const seen = new Map();
  const note = (name, where) => {
    const m = NUM.exec(name);
    if (!m || !/\.md$/i.test(name)) return;
    if (!seen.has(m[1])) seen.set(m[1], new Map());
    const byName = seen.get(m[1]);
    if (!byName.has(name)) byName.set(name, where);
  };
  try { for (const f of fs.readdirSync(path.join(root, folder))) note(f, 'working tree'); } catch {}
  if (branches) {
    const refs = (tryGit(['for-each-ref', '--format=%(refname:short)', '--sort=-committerdate', 'refs/heads'], root) || '').split('\n').filter(Boolean).slice(0, maxBranches);
    for (const ref of refs) {
      const out = tryGit(['ls-tree', '--name-only', `${ref}:${folder}`], root);
      if (out) for (const f of out.split('\n').filter(Boolean)) note(f, ref);
    }
  }
  const nums = [...seen.keys()];
  const width = nums.length ? Math.max(...nums.map((n) => n.length)) : 4;
  const highest = nums.length ? Math.max(...nums.map(Number)) : 0;
  const next = String(highest + 1).padStart(width, '0');
  const duplicates = [...seen].filter(([, names]) => names.size > 1).map(([number, names]) => ({ number, files: [...names].map(([file, where]) => ({ file, where })) }));
  return { dir: folder, next, highest: highest ? String(highest).padStart(width, '0') : null, duplicates };
}
