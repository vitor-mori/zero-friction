#!/usr/bin/env node
// The base rule "every new unit gets a folder of its own" and the tests that go with it, checked on the files a change
// adds, plus the line limits the project set (files.maxLines). A delivery once added helpers and a type as loose files
// beside a component, with no test of their own, and the rule lived only in prose.
//
// - loose: a new source file in a folder that already existed, whose name is not the folder's (a `select/` folder takes
//   `select.component.ts` and `select.types.ts`; `format-helpers.ts` beside them is a unit of its own: put it in
//   `select/format-helpers/`). Java, Kotlin, C#, Go and Rust are left out: a folder there is a package or module.
// - no test: a new source file that exports code (not only types) with no test file of the same name anywhere in
//   the repository (`<name>.spec.ts`, `<name>.test.js`, `<Name>Test.java`, `<name>_test.go`).
// - too long: a changed file over its files.maxLines limit (glob -> lines), the limit a project skill states, held
//   here when no lint rule holds it.
// Each item is `missing` (fix it, or say in the report why it stays) or `check` (already so before the change).
// Usage: new-units.mjs [--base <ref>] [--json]. Exit 1 when an item is missing.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { tryGit } from '../lib/run.mjs';
import { ownBase } from '../lib/branch-start.mjs';

const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|dart|py|java|kt|kts|cs|go|rs)$/;
const FOLDER_LANGS = /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|dart)$/;
const TEST = /\.(spec|test|stories|e2e)\.[\w]+$|(^|\/)(__tests__|__mocks__|e2e|tests?|testing|fixtures?)\/|Tests?\.(java|kt|cs)$|_test\.(go|dart|py)$|(^|\/)test_[^/]+\.py$/;
const NOT_A_UNIT = /(^|\/)(index|public[-_]api|main|mod|lib|__init__)\.[\w]+$|\.d\.ts$|\.config\.[\w]+$|(^|\/)(vite|vitest|jest|eslint|prettier|tailwind|postcss|webpack|rollup|playwright|karma)\.[\w.]+$/;
const DEFAULT_EXCLUDE = ['**/node_modules/**', '**/dist/**', '**/build/**', '**/generated/**', '.zero-friction/**', '.claude/**', '.agents/**'];

export function fileSettings(config) {
  const f = config.files || {};
  return { unitFolders: f.unitFolders !== false, unitTests: f.unitTests !== false, exclude: [...DEFAULT_EXCLUDE, ...(f.exclude || [])], maxLines: f.maxLines || {} };
}

const stem = (f) => path.posix.basename(f).split('.')[0];
const lines = (t) => (t.endsWith('\n') ? t.slice(0, -1) : t).split('\n').length;

// Code that runs: a function, class or value export, not only types and interfaces.
export function exportsCode(text, file) {
  if (/\.(java|kt|kts|cs)$/.test(file)) return /\b(public|internal)\s+(?:(?:static|final|abstract|sealed|open|data)\s+)*(class|object|record|enum)\b/.test(text) && !/^\s*public\s+(interface|@interface)\b/m.test(text.replace(/^\s*(package|import)\b.*$/gm, ''));
  if (/\.py$/.test(file)) return /^(def|class|async def)\s+[A-Za-z]/m.test(text);
  if (/\.go$/.test(file)) return /^func\s+(\([^)]*\)\s*)?[A-Z]/m.test(text);
  if (/\.rs$/.test(file)) return /^\s*pub\s+(fn|struct|enum)\b/m.test(text);
  if (/\.(vue|svelte)$/.test(file)) return true;
  return /^\s*export\s+(default\s+)?(async\s+)?(function|class|const|let|var|enum)\b|^\s*export\s+default\s+(?!interface|type)/m.test(text);
}

export function newUnits(root, config, { base } = {}) {
  const s = fileSettings(config);
  const start = base || ownBase(root, config);
  const excluded = (f) => s.exclude.some((g) => matches(g, f));
  const added = new Set([
    ...((start && tryGit(['diff', '--name-only', '--diff-filter=A', start], root)) || '').split('\n'),
    ...(tryGit(['ls-files', '--others', '--exclude-standard'], root) || '').split('\n'),
  ].filter((f) => f && !excluded(f) && fs.existsSync(path.join(root, f))));
  const atStart = (dir) => !!start && !!tryGit(['ls-tree', '--name-only', start, `${dir}/`], root);
  const all = [...new Set([...(tryGit(['ls-files'], root) || '').split('\n'), ...added])].filter(Boolean);
  const items = [];
  for (const f of [...added].sort()) {
    if (!CODE.test(f) || TEST.test(f) || NOT_A_UNIT.test(f)) continue;
    const dir = path.posix.dirname(f);
    const name = stem(f);
    if (s.unitFolders && FOLDER_LANGS.test(f) && dir !== '.' && atStart(dir) && name !== path.posix.basename(dir)) {
      items.push({ kind: 'loose', file: f, status: 'missing', why: `a new unit beside the files of ${dir}/: move it to ${dir}/${name}/${path.posix.basename(f)} (a folder of its own, nested by context), with its test` });
    }
    if (s.unitTests) {
      let text = ''; try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch {}
      if (!exportsCode(text, f)) continue;
      const lower = name.toLowerCase();
      const tested = all.some((t) => TEST.test(t) && (stem(t).toLowerCase() === lower || stem(t).toLowerCase() === `${lower}test` || stem(t).toLowerCase() === `${lower}_test` || stem(t).toLowerCase() === `test_${lower}`));
      if (!tested) items.push({ kind: 'no test', file: f, status: 'missing', why: `exports code and no test file is named after it (${name}.spec.*, ${name}.test.*, ${name}Test.*): add one next to it, or say in the report which test covers it` });
    }
  }
  const changed = [...new Set([...((start && tryGit(['diff', '--name-only', '--diff-filter=AM', start], root)) || '').split('\n'), ...added])].filter((f) => f && !excluded(f) && fs.existsSync(path.join(root, f)));
  for (const f of changed.sort()) {
    const limit = Object.entries(s.maxLines).find(([g]) => matches(g, f))?.[1];
    if (!(limit > 0)) continue;
    const n = lines(fs.readFileSync(path.join(root, f), 'utf8'));
    if (n <= limit) continue;
    const before = start && !added.has(f) ? tryGit(['show', `${start}:${f}`], root) : null;
    const was = before != null ? lines(before) : 0;
    items.push({ kind: 'too long', file: f, status: was > limit ? 'check' : 'missing', why: `${n} lines, over the ${limit} the project set (files.maxLines)${was > limit ? `; it already had ${was}` : ''}: split it by responsibility, each part in its own folder` });
  }
  return { base: start, items };
}

export function describeUnits(r) {
  if (!r.items.length) return 'New files: each unit has its folder and test; no file over its line limit.';
  return r.items.map((i) => `${i.status.padEnd(7)} ${i.kind}: ${i.file} — ${i.why}`).join('\n');
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  const r = newUnits(root, config, { base: typeof flags.base === 'string' ? flags.base : undefined });
  console.log(flags.json ? JSON.stringify(r, null, 2) : describeUnits(r));
  process.exit(r.items.some((i) => i.status === 'missing') ? 1 : 0);
}
