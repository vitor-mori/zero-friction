// Nx's cache inputs: root configs that every target reads (tsconfig.base.json, a babel or jest preset) belong in
// namedInputs.sharedGlobals (or an input that names them). Left out, a change to one of them keeps the cached
// typecheck, build and test results of every project, and CI passes on stale results. Lint configs are left out when
// an inferring plugin (@nx/eslint/plugin, @nx/oxlint) already puts them in the lint target's inputs, and otherwise
// belong to targetDefaults.lint.inputs, never to sharedGlobals, where one rule change would throw away every build's
// cache. Formatter configs feed no cached target and are never named.
import fs from 'node:fs';
import path from 'node:path';
import { parseJsonc } from '../../lib/jsonc.mjs';

const SHARED_CONFIGS = ['tsconfig.base.json', 'babel.config.json', 'vitest.workspace.ts', 'jest.preset.js'];
const LINT_CONFIGS = ['eslint.config.mjs', 'eslint.config.js', 'eslint.config.cjs', 'eslint.config.ts', '.eslintrc.json', '.eslintrc.js', '.eslintrc.cjs', '.oxlintrc.json', 'oxlint.json'];
// Plugins that infer the lint target with its root config among the inputs.
const LINT_PLUGINS = /^@nx\/(eslint\/plugin|oxlint)/;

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
  const inputs = inputStrings(nx);
  const named = (f) => inputs.some((s) => s.includes(f));
  const plugins = (nx.plugins || []).map((p) => (typeof p === 'string' ? p : p?.plugin || ''));
  const inferredLint = plugins.some((p) => LINT_PLUGINS.test(p));
  const exists = (f) => fs.existsSync(path.join(root, f));
  const out = [];
  const shared = SHARED_CONFIGS.filter((f) => exists(f) && !named(f));
  if (shared.length) {
    const sg = nx.namedInputs?.sharedGlobals;
    const empty = !Array.isArray(sg) || !sg.length;
    out.push({ kind: 'nx inputs', file, what: `${empty ? `namedInputs.sharedGlobals is ${sg === undefined ? 'missing' : 'empty'} and ` : ''}no input names ${shared.join(', ')}: a change to them keeps every project's cached results`, fix: `add them to namedInputs.sharedGlobals (${shared.map((f) => `"{workspaceRoot}/${f}"`).join(', ')}) and keep "sharedGlobals" in the default input` });
  }
  const lint = inferredLint ? [] : LINT_CONFIGS.filter((f) => exists(f) && !named(f));
  if (lint.length && nx.targetDefaults?.lint) {
    out.push({ kind: 'nx inputs', file, what: `the lint target's inputs do not name ${lint.join(', ')}: a rule change keeps the cached lint results`, fix: `add ${lint.map((f) => `"{workspaceRoot}/${f}"`).join(', ')} to targetDefaults.lint.inputs (not to sharedGlobals, which would drop every build's cache on a lint change)` });
  }
  return out;
}
