// Nx's cache inputs: root configs every project reads (tsconfig.base.json, the root lint and format configs) belong in
// namedInputs.sharedGlobals (or an input that names them). Left out, a change to one of them keeps the cached lint,
// typecheck and test results of every project, and CI passes on stale results.
import fs from 'node:fs';
import path from 'node:path';
import { parseJsonc } from '../../lib/jsonc.mjs';

const ROOT_CONFIGS = ['tsconfig.base.json', 'eslint.config.mjs', 'eslint.config.js', 'eslint.config.cjs', 'eslint.config.ts', '.eslintrc.json', '.eslintrc.js', '.eslintrc.cjs', '.oxlintrc.json', 'oxlint.json', 'biome.json', 'biome.jsonc', '.prettierrc', '.prettierrc.json', '.oxfmtrc.json', 'babel.config.json', 'vitest.workspace.ts', 'jest.preset.js'];

// Every string under namedInputs and the targets' inputs: what the cache reads, by name or by path.
function inputStrings(nx) {
  const out = [];
  const walk = (v) => { if (typeof v === 'string') out.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(nx.namedInputs || {});
  for (const t of Object.values(nx.targetDefaults || {})) walk(t?.inputs || []);
  return out;
}

export function nxInputFindings(root) {
  const file = 'nx.json';
  let nx;
  try { nx = parseJsonc(fs.readFileSync(path.join(root, file), 'utf8')); } catch { return []; }
  const present = ROOT_CONFIGS.filter((f) => fs.existsSync(path.join(root, f)));
  if (!present.length) return [];
  const shared = nx.namedInputs?.sharedGlobals;
  const inputs = inputStrings(nx);
  const uncovered = present.filter((f) => !inputs.some((s) => s.includes(f)));
  if (!uncovered.length) return [];
  const empty = !Array.isArray(shared) || !shared.length;
  return [{ kind: 'nx inputs', file, what: `${empty ? `namedInputs.sharedGlobals is ${shared === undefined ? 'missing' : 'empty'}` : 'no input names'} ${uncovered.join(', ')}${empty ? ' although they sit at the root' : ''}: a change to them keeps every project's cached results`, fix: `add them to namedInputs.sharedGlobals (${uncovered.map((f) => `"{workspaceRoot}/${f}"`).join(', ')}) and keep "sharedGlobals" in the default input` }];
}
