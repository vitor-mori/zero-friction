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
// - stories: a second story file beside a component: one stays there, the others go to <component>/stories/<category>/.
// - shared style: a new style file that no component of the same name owns, outside designSystem.stylesHome.
// Each item is `missing` (fix it, or say in the report why it stays) or `check` (already so before the change).
// Usage: new-units.mjs [--base <ref>] [--json]. Exit 1 when an item is missing.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { tryGit } from '../lib/run.mjs';
import { ownBase } from '../lib/branch-start.mjs';
import { isUnchecked } from '../lib/unchecked.mjs';

const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|dart|py|java|kt|kts|cs|go|rs)$/;
const FOLDER_LANGS = /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|dart)$/;
const TEST = /\.(spec|test|stories|e2e)\.[\w]+$|(^|\/)(__tests__|__mocks__|e2e|tests?|testing|fixtures?)\/|Tests?\.(java|kt|cs)$|_test\.(go|dart|py)$|(^|\/)test_[^/]+\.py$/;
const NOT_A_UNIT = /(^|\/)(index|public[-_]api|main|mod|lib|__init__)\.[\w]+$|\.d\.ts$|\.config\.[\w]+$|(^|\/)(vite|vitest|jest|eslint|prettier|tailwind|postcss|webpack|rollup|playwright|karma)\.[\w.]+$/;
const DEFAULT_EXCLUDE = ['**/node_modules/**', '**/dist/**', '**/build/**', '**/generated/**', '.zero-friction/**', '.claude/**', '.agents/**'];

const STORY = /\.stories\.[\w]+$/;
const STYLE = /\.(css|scss|sass|less|styl)$/;
const GLOBAL_STYLE = /^(styles?|globals?|index|main|app|root|theme|themes|variables|tokens|reset|normalize|fonts?|base|print)$/i;

export function fileSettings(config) {
  const f = config.files || {};
  return { unitFolders: f.unitFolders !== false, unitTests: f.unitTests !== false, storiesFolder: f.storiesFolder !== false, componentStyles: f.componentStyles !== false, exclude: [...DEFAULT_EXCLUDE, ...(f.exclude || [])], unchecked: (file) => isUnchecked(config, file), maxLines: f.maxLines || {} };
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
  const excluded = (f) => s.exclude.some((g) => matches(g, f)) || s.unchecked(f);
  const added = new Set([
    ...((start && tryGit(['diff', '--name-only', '--diff-filter=A', start], root)) || '').split('\n'),
    ...(tryGit(['ls-files', '--others', '--exclude-standard'], root) || '').split('\n'),
  ].filter((f) => f && !excluded(f) && fs.existsSync(path.join(root, f))));
  const atStart = (dir) => !!start && !!tryGit(['ls-tree', '--name-only', start, `${dir}/`], root);
  const all = [...new Set([...(tryGit(['ls-files'], root) || '').split('\n'), ...added])].filter((f) => f && fs.existsSync(path.join(root, f)));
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
  // Stories: one file beside the component (its own); more than one go to <component>/stories/<category>/, so the
  // component's folder does not fill with story files (a navigation component once had a dozen beside it).
  // Counted per component: a story file is its component's own when a source file of the same stem sits beside it
  // (Input.stories.tsx next to Input.tsx, in a flat folder of several components); a second one for the same
  // component, or one named for no component there, is an extra.
  if (s.storiesFolder) {
    for (const f of [...added].filter((x) => STORY.test(x)).sort()) {
      const dir = path.posix.dirname(f);
      if (/(^|\/)(stories|__stories__|docs|examples)(\/|$)/.test(dir)) continue;
      const here = all.filter((o) => path.posix.dirname(o) === dir);
      const codeStems = new Set(here.filter((o) => CODE.test(o) && !TEST.test(o) && !STYLE.test(o) && !STORY.test(o)).map((o) => stem(o)));
      // A folder with no component source of its own is a workshop folder (a separate Storybook app): stories gather there.
      if (!codeStems.size) continue;
      // A docs page (.mdx) beside a component's stories is part of them, not a second story file.
      const stories = here.filter((o) => STORY.test(o) && !/\.mdx$/.test(o));
      if (/\.mdx$/.test(f) && codeStems.has(stem(f))) continue;
      const sameStem = stories.filter((o) => stem(o) === stem(f));
      const orphan = !codeStems.has(stem(f)) && stories.length > 1;
      if (sameStem.length > 1 || orphan) items.push({ kind: 'stories', file: f, status: 'missing', why: `${sameStem.length > 1 ? `a second story file for ${stem(f)}` : `a story file named for no component in ${dir}/`} (${stories.map((o) => path.posix.basename(o)).join(', ')}): keep one beside each component, its own, and move the others to ${dir === '.' ? '' : `${dir}/`}stories/<category>/` });
    }
  }
  // Styles: a style file belongs to a component (the same name beside it) or to the design system's foundation
  // library (designSystem.stylesHome), where reusable rules live as mixins or classes. A shared style file beside the
  // components spreads rules no component owns.
  if (s.componentStyles) {
    const homes = [].concat(config.designSystem?.stylesHome || []).filter(Boolean).map((h) => String(h).replace(/^\.\//, '').replace(/\/+$/, ''));
    for (const f of [...added].sort()) {
      if (!STYLE.test(f) || homes.some((h) => f.startsWith(`${h}/`))) continue;
      // An app's entry, global and theme styles, and assets, are not shared component styles.
      // A styles/ folder counts as global only at the top of an app or package (styles/, src/styles/); one inside a
      // library's components (libs/ui/src/lib/styles/) is the shared file this check is for.
      if (GLOBAL_STYLE.test(stem(f).replace(/^_/, '')) || /(^|\/)(assets|public|static|themes?|vendor)\//.test(f) || /^((apps|libs|packages|projects)\/[^/]+\/)?(src\/)?styles?\//.test(f)) continue;
      const dir = path.posix.dirname(f);
      const sources = all.filter((o) => o !== f && !STYLE.test(o) && (CODE.test(o) || /\.(html?|astro)$/.test(o)) && !TEST.test(o) && path.posix.dirname(o) === dir);
      // Owned: a source of the same stem beside it; in a folder-based component (index.*, or a file named after the
      // folder), the style named after the folder or index. Any other name beside a component (_card-frame.scss in
      // expansion/) is another component's look or a shared file.
      const sf = stem(f).replace(/^_/, '');
      const folder = path.posix.basename(dir);
      const own = sources.some((o) => stem(o) === sf) || ((sf === folder || sf === 'index') && sources.some((o) => stem(o) === 'index' || stem(o) === folder));
      if (own) continue;
      items.push({ kind: 'shared style', file: f, status: 'missing', why: `a style file no component owns: put the rules in the component that uses them (its own style file, or the component itself when they are shared)${homes.length ? `, or, for rules meant for reuse, in ${homes.join(' or ')} as a mixin or class imported where needed` : '; rules meant for reuse go in the design system\'s foundation library (designSystem.stylesHome), as a mixin or class'}` });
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
