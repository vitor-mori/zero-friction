// A tool or workspace decision: workspace-wide files, or executors, builders and dependencies the change swaps, and
// whether a decision record covers it.
import fs from 'node:fs';
import path from 'node:path';
import { linesAdded, linesRemoved } from '../../lib/diff/lines.mjs';
import { tryGit } from '../../lib/run.mjs';
import { walk, rel, WORKSPACE } from './files.mjs';

// The blocks of package.json that list dependencies. Any other "x": "1.2.3" line (version, packageManager, engines,
// an override) is no dependency: a release bump once asked for a decision record every time.
export const DEP_BLOCKS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const parse = (text) => { try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : null; } catch { return null; } };
const depsOf = (pkg) => Object.assign({}, ...DEP_BLOCKS.map((b) => (pkg?.[b] && typeof pkg[b] === 'object' ? pkg[b] : {})));

// The dependencies package.json adds, removes or moves to another version since `start` (HEAD when there is none),
// from the two files parsed; null when either does not parse (the caller reads the diff's lines then).
export function dependencyChanges(root, start, file = 'package.json') {
  let now = null;
  try { now = parse(fs.readFileSync(path.join(root, file), 'utf8')); } catch { now = {}; }
  const text = tryGit(['show', `${start || 'HEAD'}:${file}`], root);
  const before = text === null ? {} : parse(text);
  if (!now || !before) return null;
  const a = depsOf(before); const b = depsOf(now);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();
}
// True when package.json changes only its own version since `start` (a release bump): no workspace decision.
export function versionBumpOnly(root, start, file = 'package.json') {
  let now = null;
  try { now = parse(fs.readFileSync(path.join(root, file), 'utf8')); } catch { return false; }
  const text = tryGit(['show', `${start || 'HEAD'}:${file}`], root);
  const before = text === null ? null : parse(text);
  if (!now || !before || now.version === before.version) return false;
  const rest = (o) => JSON.stringify({ ...o, version: undefined });
  return rest(now) === rest(before);
}
const NOT_DEP = new Set(['version', 'name', 'packageManager', 'node', 'npm', 'pnpm', 'yarn']);

// What a tool or workspace decision is about: executors, builders and dependencies the change adds or removes.
function decisionTerms(root, start, files) {
  const terms = new Set();
  for (const f of files) {
    if (!/(^|\/)(project|angular|workspace)\.json$|(^|\/)package\.json$|^nx\.json$/.test(f)) continue;
    const deps = f === 'package.json' ? dependencyChanges(root, start, f) : null;
    if (deps) for (const d of deps) terms.add(d);
    for (const l of [...linesAdded(root, start, f), ...linesRemoved(root, start, f)]) {
      const ex = /"(executor|builder)"\s*:\s*"([^"]+)"/.exec(l);
      if (ex) terms.add(ex[2]);
      // A package.json that does not parse: its lines, without the keys that are never a dependency.
      const dep = /^\s*"(@?[\w.-]+(?:\/[\w.-]+)?)"\s*:\s*"[\^~]?\d/.exec(l);
      if (dep && f === 'package.json' && !deps && !NOT_DEP.has(dep[1])) terms.add(dep[1]);
    }
  }
  return [...terms];
}

// The names a record may use for a term: the executor itself (@nx/eslint:lint) or its package (@nx/eslint). A record
// of the tool choice names the package; one session was asked for a record that ADR 0042 already held.
export function namesOf(term) {
  const pkg = String(term).split(':')[0];
  return [...new Set([term, pkg].filter(Boolean))];
}

export function decisionRecord(ctx) {
  const { root, start, files, inDiff, decisions } = ctx;
  const ws = files.filter((f) => WORKSPACE.test(f) && !(f === 'package.json' && versionBumpOnly(root, start, f)));
  const terms = decisionTerms(root, start, files);
  if (!ws.length && !terms.length) return;
  const adrs = walk(path.join(root, decisions), (q) => /\.md$/i.test(q)).map((q) => rel(root, q));
  const added = adrs.filter((a) => inDiff.has(a));
  const named = (t, x) => namesOf(x).some((n) => t.includes(n));
  const hits = adrs.filter((a) => { try { const t = fs.readFileSync(path.join(root, a), 'utf8'); return terms.some((x) => named(t, x)); } catch { return false; } });
  const status = added.length || hits.length ? 'present' : (terms.length ? 'missing' : 'check');
  ctx.push({ kind: 'decision record', project: '(workspace)', file: added[0] || hits[0] || `${decisions}/NNNN-<title>.md`, status,
    why: status === 'present' ? (added.length ? 'decision record added' : `an existing record names ${terms.filter((x) => hits.some((h) => named(fs.readFileSync(path.join(root, h), 'utf8'), x))).join(', ')}`)
      : terms.length ? `the change swaps or adds ${terms.slice(0, 4).join(', ')}: a decision record when other projects follow or it sets a workspace convention (recording-decisions); the version stays in package.json`
      : `workspace-wide file(s) changed (${ws.slice(0, 3).join(', ')}): a record only if this sets a convention (recording-decisions)` });
}
