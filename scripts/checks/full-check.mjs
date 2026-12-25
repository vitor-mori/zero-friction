#!/usr/bin/env node
// Runs every item of commands.fullCheck (and each project's own) from the repository root, reports each by name, and
// when all pass on a clean working tree records a stamp for the tree of HEAD. push.mjs asks for that stamp, so a push
// never goes with a list of checks picked by hand (one session left out a restricted lint and pushed with it failing).
// The stamp lives in git's common directory (<git-common-dir>/zero-friction/full-check.json), one per branch.
// Usage: full-check.mjs [--json] | full-check.mjs status [--json]
// Exit: 0 all passed (or status: stamped for this tree), 1 a check failed (or status: no stamp), 2 no fullCheck items.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, checkList } from '../lib/config.mjs';
import { sh, tryGit } from '../lib/run.mjs';
import { tail } from '../lib/hookio.mjs';
import { currentBranch } from '../lib/branch-start.mjs';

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
  const common = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], root);
  return common ? path.join(common, 'zero-friction', 'full-check.json') : null;
};
const treeOf = (root) => tryGit(['rev-parse', 'HEAD^{tree}'], root);
const clean = (root) => (tryGit(['status', '--porcelain', '--untracked-files=no'], root) ?? 'x') === '';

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
  const results = items.map((x) => { const r = sh(x.run, root, timeoutMs); return { name: x.name, run: x.run, ok: r.ok, output: r.ok ? '' : tail(r.output, 3000) }; });
  const passed = items.length > 0 && results.every((r) => r.ok);
  let stamped = false;
  if (passed && clean(root)) {
    const f = stampFile(root);
    if (f) {
      const all = readStamps(root);
      all[currentBranch(root) || 'HEAD'] = { tree: treeOf(root), at: new Date().toISOString(), names: items.map((x) => x.name) };
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(all, null, 2));
      stamped = true;
    }
  }
  return { passed, stamped, dirty: passed && !stamped, results };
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
    for (const x of r.results) console.log(`${x.ok ? 'pass' : 'FAIL'} ${x.name}: ${x.run}${x.ok ? '' : `\n${x.output}`}`);
    if (r.dirty) console.log('All passed, but the working tree has uncommitted changes: commit, then run it again for the push to count it.');
    if (r.stamped) console.log('All passed; recorded for this tree.');
  }
  process.exit(r.passed ? 0 : 1);
}
