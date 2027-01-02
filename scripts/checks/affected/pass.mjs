// The record that the affected checks passed on a tree, read by push.mjs when the project's PR pipeline runs the full
// suite (fullCheckBeforePush "auto"): the push then needs these checks on HEAD's tree, not the whole commands.fullCheck.
// One record per checkout (the plugin's state folder, keyed by the checkout's path): the tree (git's tree hash, as
// HEAD's tree once committed, or the uncommitted changes with every change staged: full-check/tree.mjs) and the files
// the checks covered, and apart from them (`tests`) the files whose affectedTests passed: the exit gate runs only the
// checks, push.mjs both. A pass on the same tree adds its files to the record; another tree replaces it.
// push.mjs writes it after its own run; the exit gate can write it when it passes (recordAffectedPass(root, files)).
import { readState, writeState, pathKey } from '../../lib/hookio.mjs';
import { tryGit } from '../../lib/run.mjs';
import { workingTree } from '../full-check/tree.mjs';

const NAME = 'affected-pass';

export function readAffectedPass(root) {
  const r = readState(NAME, pathKey(root), null);
  return r && typeof r.tree === 'string' && Array.isArray(r.files) ? { ...r, tests: Array.isArray(r.tests) ? r.tests : [] } : null;
}

// tree defaults to the tree the working tree makes with every change staged (HEAD's own on a clean tree). `tests`: the
// files whose affected tests passed too.
export function recordAffectedPass(root, files, tree = null, { tests = [] } = {}) {
  const t = tree || workingTree(root) || tryGit(['rev-parse', 'HEAD^{tree}'], root);
  if (!t) return null;
  const kept = readAffectedPass(root);
  const same = kept && kept.tree === t;
  const all = [...new Set([...(same ? kept.files : []), ...files])].sort();
  const tested = [...new Set([...(same ? kept.tests : []), ...tests])].sort();
  const value = { tree: t, files: all, ...(tested.length ? { tests: tested } : {}), at: new Date().toISOString() };
  writeState(NAME, pathKey(root), value);
  return value;
}

// True when the record is for this tree and covers every one of these files (with tests, their affected tests too).
export function affectedPassed(root, tree, files, { tests = false } = {}) {
  const r = readAffectedPass(root);
  if (!r || !tree || r.tree !== tree) return false;
  const have = new Set(tests ? r.files.filter((f) => r.tests.includes(f)) : r.files);
  return files.every((f) => have.has(f));
}
