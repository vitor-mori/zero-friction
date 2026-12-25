#!/usr/bin/env node
// Steps a decision record or a spec makes mandatory before a change to some paths lands (config `gates`). One session
// read a decision record that asked for a model evaluation before changing a guide the model reads, changed the
// guide, committed and pushed, and only then asked. A gate is held until `done` records the step on this branch.
// Records live in git's common directory (<git-common-dir>/zero-friction/gates.json), per branch.
// Usage:
//   gates.mjs list [--json]                 gates the branch's changed files reach, done or not
//   gates.mjs check [--json]                exit 1 while one of them is not done
//   gates.mjs done <name> --by "<who>" [--note "..."]   record the step, after it ran and the person agreed
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, gatesFor } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { tryGit, changedFiles } from '../lib/run.mjs';
import { ownBase, currentBranch } from '../lib/branch-start.mjs';

const file = (root) => {
  const common = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], root);
  return common ? path.join(common, 'zero-friction', 'gates.json') : null;
};
const readAll = (root) => { try { return JSON.parse(fs.readFileSync(file(root), 'utf8')); } catch { return {}; } };

// [{ name, step, decision, files, done }] for the gates the change reaches (from `base`, default the branch's start).
export function reachedGates(root, config, { base } = {}) {
  const files = changedFiles(root, null, base || ownBase(root, config) || undefined);
  const records = readAll(root)[currentBranch(root) || 'HEAD'] || {};
  const by = new Map();
  for (const f of files) for (const g of gatesFor(config, f, matches)) {
    if (!by.has(g.name)) by.set(g.name, { name: g.name, step: g.step, decision: g.decision || '', files: [], done: records[g.name] || null });
    by.get(g.name).files.push(f);
  }
  return [...by.values()];
}

export function markDone(root, config, name, by, note = '') {
  if (!(config.gates || []).some((g) => g.name === name)) throw new Error(`No gate named "${name}" in the config.`);
  if (!by) throw new Error('--by "<who>" is required: the person who agreed the step was done.');
  const f = file(root);
  if (!f) throw new Error('Not a git repository.');
  const all = readAll(root);
  const branch = currentBranch(root) || 'HEAD';
  all[branch] = { ...(all[branch] || {}), [name]: { by, note, at: new Date().toISOString(), head: tryGit(['rev-parse', 'HEAD'], root) } };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(all, null, 2));
  return all[branch][name];
}

export function describeGate(g) {
  return `${g.name}${g.decision ? ` (${g.decision})` : ''}: ${g.step} [${g.files.slice(0, 3).join(', ')}${g.files.length > 3 ? `, +${g.files.length - 3}` : ''}]`;
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  const [cmd, name] = _;
  try {
    if (cmd === 'done') {
      if (!name) throw new Error('Usage: gates.mjs done <name> --by "<who>" [--note "..."]');
      const r = markDone(root, config, name, typeof flags.by === 'string' ? flags.by : '', typeof flags.note === 'string' ? flags.note : '');
      console.log(flags.json ? JSON.stringify(r) : `Gate ${name} recorded as done on this branch (by ${r.by}).`);
      process.exit(0);
    }
    if (cmd !== 'list' && cmd !== 'check') throw new Error('Usage: gates.mjs list | check | done <name> --by "<who>"');
    const gates = reachedGates(root, config);
    const open = gates.filter((g) => !g.done);
    if (flags.json) console.log(JSON.stringify(cmd === 'check' ? open : gates, null, 2));
    else if (!gates.length) console.log('No gate is reached by this change.');
    else for (const g of gates) console.log(`${g.done ? 'done' : 'OPEN'} ${describeGate(g)}`);
    process.exit(cmd === 'check' && open.length ? 1 : 0);
  } catch (e) { console.error(e.message); process.exit(2); }
}
