// Checks a branch must pass before it leaves the machine: frozen files untouched and mirrored folders in sync.
// Used by delivery/push.mjs, the write guard and friction/mirror.mjs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { tryGit } from './run.mjs';
import { ownBase } from './branch-start.mjs';
import { matches } from './glob.mjs';

// paths.frozen: globs of files that must not change once they exist, such as the migration guide of a version
// already released. New files under the same globs are fine: a release adds them.
export function frozenGlobs(config) { return Array.isArray(config.paths?.frozen) ? config.paths.frozen.filter((g) => typeof g === 'string' && g) : []; }
export function isFrozen(config, rel) { return frozenGlobs(config).some((g) => matches(g, rel)); }

// Files that existed at the base and were changed, renamed or deleted by the work and match paths.frozen.
export function frozenChanges(root, config) {
  const globs = frozenGlobs(config);
  if (!globs.length) return [];
  const base = ownBase(root, config);
  const from = base || 'HEAD';
  const out = tryGit(['diff', '--name-status', '--no-renames', from], root) || '';
  const staged = tryGit(['diff', '--cached', '--name-status', '--no-renames', from], root) || '';
  const hit = new Set();
  for (const line of `${out}\n${staged}`.split('\n')) {
    const [status, file] = line.split('\t');
    if (!file || status === 'A') continue;
    if (globs.some((g) => matches(g, file))) hit.add(file);
  }
  return [...hit].sort();
}

// mirror: [{ from, to }]: a folder kept as an exact copy of another (agents or skills written once for several
// tools, such as .agents/skills read by Codex and .claude/skills read by Claude Code).
export function mirrors(config) {
  return (Array.isArray(config.mirror) ? config.mirror : []).filter((m) => m && typeof m.from === 'string' && typeof m.to === 'string' && m.from && m.to);
}

function filesUnder(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.isFile()) out.push(path.relative(dir, p).split(path.sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}
const hash = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');

// Differences between each source and its copy: { from, to, missing, extra, changed }.
export function mirrorDiff(root, config) {
  return mirrors(config).map(({ from, to }) => {
    const a = path.join(root, from); const b = path.join(root, to);
    const src = filesUnder(a); const dst = new Set(filesUnder(b));
    const missing = src.filter((f) => !dst.has(f));
    const changed = src.filter((f) => dst.has(f) && hash(path.join(a, f)) !== hash(path.join(b, f)));
    const extra = [...dst].filter((f) => !src.includes(f));
    return { from, to, missing, extra, changed };
  }).filter((d) => d.missing.length || d.extra.length || d.changed.length);
}

// Makes each copy match its source: copies what is missing or changed and deletes files the source no longer has.
export function syncMirror(root, config) {
  const done = [];
  for (const d of mirrorDiff(root, config)) {
    for (const f of [...d.missing, ...d.changed]) {
      const dest = path.join(root, d.to, f);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(root, d.from, f), dest);
    }
    for (const f of d.extra) fs.rmSync(path.join(root, d.to, f), { force: true });
    done.push(d);
  }
  return done;
}

export function describeMirror(diffs) {
  return diffs.map((d) => `${d.to} differs from ${d.from}: ${[d.missing.length && `${d.missing.length} missing`, d.changed.length && `${d.changed.length} changed`, d.extra.length && `${d.extra.length} extra`].filter(Boolean).join(', ')} (${[...d.missing, ...d.changed, ...d.extra].slice(0, 5).join(', ')})`).join('\n');
}
