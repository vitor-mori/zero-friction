#!/usr/bin/env node
// Runs every item of commands.fullCheck (and each project's own) from the repository root, reports each by name, and
// when all pass on a clean working tree records a stamp for the tree of HEAD. push.mjs asks for that stamp, so a push
// never goes with a list of checks picked by hand (one session left out a restricted lint and pushed with it failing).
// The stamp lives in git's common directory (<git-common-dir>/zero-friction/full-check.json), one per branch.
// A check whose every error line is a live known failure of that command (known-failures.mjs: the person accepted it
// as outside the work) counts as passed and is reported as known, so ready.mjs does not ask for a pass that only the
// person's fix apart can give.
// Usage: full-check.mjs [--json] | full-check.mjs status [--json]
// Exit: 0 all passed, known failures included (or status: stamped for this tree), 1 a check failed (or status: no stamp), 2 no fullCheck items.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, checkList } from '../lib/config.mjs';
import { shCheck, tryGit, gitCommonDir } from '../lib/run.mjs';
import { tail } from '../lib/hookio.mjs';
import { currentBranch } from '../lib/branch-start.mjs';
import { classify } from './known-failures.mjs';

// The items to run, each once: the top-level list, then each project's own.
export function fullCheckItems(config) {
  const seen = new Set();
  const out = [];
  for (const x of [...checkList(config.commands?.fullCheck), ...(config.projects || []).flatMap((p) => checkList(p.commands?.fullCheck))]) {
    if (seen.has(x.run)) continue;
    seen.add(x.run);
    out.push(x);
  }
  return out;
}

const stampFile = (root) => {
  const common = gitCommonDir(root);
  return common ? path.join(common, 'zero-friction', 'full-check.json') : null;
};
const treeOf = (root) => tryGit(['rev-parse', 'HEAD^{tree}'], root);
// Changes git does not hold in HEAD's tree, untracked files included (a new file the checks read but the commit would
// leave out), apart from the plugin's own folder and the worktree slot file. Null when git cannot tell.
export function workingChanges(root) {
  const out = tryGit(['status', '--porcelain'], root);
  if (out === null) return null;
  return out.split('\n').filter(Boolean).filter((l) => !/^[ MADRCUT?!]{1,2}\s+"?(\.zero-friction\/|\.zf-slot"?$)/.test(l));
}
const clean = (root) => workingChanges(root)?.length === 0;

// The untracked files among workingChanges(): they keep the pass from being recorded, so every place that reports a
// missing record (this script, push.mjs, ready.mjs, the exit gate) names them.
export function untrackedFiles(changes) {
  return (changes || []).filter((l) => l.startsWith('??')).map((l) => l.replace(/^\?\?\s+/, '').replace(/^"(.*)"$/, '$1'));
}
export function untrackedNote(files) {
  if (!files.length) return '';
  return `untracked files ${files.slice(0, 5).join(', ')}${files.length > 5 ? `, … (${files.length})` : ''} block the record: commit, ignore or remove them`;
}

function readStamps(root) {
  const f = stampFile(root);
  try { return f ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; } catch { return {}; }
}

// { stamped, tree, at, names } for the current branch: stamped is true when the last full pass was on this tree.
export function fullCheckStatus(root) {
  const branch = currentBranch(root) || 'HEAD';
  const s = readStamps(root)[branch];
  const tree = treeOf(root);
  return { branch, tree, stamped: !!s && s.tree === tree, at: s?.at || null, names: s?.names || [] };
}

export function runFullCheck(root, config, { timeoutMs = 3600e3 } = {}) {
  const items = fullCheckItems(config);
  const results = items.map((x) => {
    const r = shCheck(x.run, root, timeoutMs);
    let known = null;
    if (!r.ok) { try { const k = classify(root, x.run, r.output); if (!k.unknown.length) known = [...new Set(k.matched.map((m) => m.id))]; } catch {} }
    return { name: x.name, run: x.run, ok: r.ok, ...(known ? { known } : {}), ...(r.crash ? { crash: r.crash } : {}), output: r.ok ? '' : tail(r.output, 3000) };
  });
  const passed = items.length > 0 && results.every((r) => r.ok || r.known);
  let stamped = false;
  const untracked = untrackedFiles(workingChanges(root));
  if (passed && clean(root)) {
    const f = stampFile(root);
    if (f) {
      const all = readStamps(root);
      const known = results.flatMap((r) => r.known || []);
      all[currentBranch(root) || 'HEAD'] = { tree: treeOf(root), at: new Date().toISOString(), names: items.map((x) => x.name), ...(known.length ? { known } : {}) };
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(all, null, 2));
      stamped = true;
    }
  }
  return { passed, stamped, dirty: passed && !stamped, untracked, results };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  if (_[0] === 'status') {
    const s = fullCheckStatus(root);
    console.log(flags.json ? JSON.stringify(s) : s.stamped ? `Full check passed on this tree (${s.at}).` : 'No full check passed on this tree yet: run full-check.mjs.');
    process.exit(s.stamped ? 0 : 1);
  }
  if (!fullCheckItems(config).length) { console.error('No commands.fullCheck items in the config.'); process.exit(2); }
  const r = runFullCheck(root, config);
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else {
    for (const x of r.results) console.log(`${x.ok ? (x.crash ? `pass (after one retry: it crashed, ${x.crash}; see unstable.mjs)` : 'pass') : x.known ? `known (${x.known.join(', ')}; accepted, handled apart)` : 'FAIL'} ${x.name}: ${x.run}${x.ok || x.known ? '' : `\n${x.output}`}`);
    if (r.dirty) console.log(`All passed, but the working tree has uncommitted changes${r.untracked.length ? ` (${untrackedNote(r.untracked)})` : ''}: commit, then run it again for the push to count it.`);
    if (r.stamped) console.log('All passed; recorded for this tree.');
  }
  process.exit(r.passed ? 0 : 1);
}
