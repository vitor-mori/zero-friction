// Paths no check reads: agent tooling (settings, skills, instructions of Claude Code, Codex, Gemini CLI, Cursor) and the
// plugin's own state (plans, evidence, the worktree slot). A change made only of these needs no build or test check,
// no evidence, no manual test, no spec or changelog and no new full check: an amend that took 12 lines of a hook out
// of .claude/settings.json once asked for the whole lint, build, test and e2e suite again before the push.
// paths.unchecked adds globs; an entry with "!" in front takes a default out (a project whose full check validates
// .claude/skills writes "!.claude/skills/**").
import { matches } from './glob.mjs';

// `.agents/` is not among them: a project may keep files its checks read there (a library may keep CHANGES.md and the
// release summary under .agents/, and a validate script checks them), so a change there needs its checks.
export const UNCHECKED_DEFAULTS = [
  '.claude/**', '.codex/**', '.gemini/**', '.cursor/**', '.zero-friction/**', '.zf-slot',
  '**/AGENTS.md', '**/CLAUDE.md', '**/GEMINI.md',
  // Setup writes these and nothing compiles or tests them; whole-repository formatters and linters still run on a
  // change of them (readsWholeRepo), so an ignore rule that hides files from a linter is still checked.
  '.gitignore', '.worktreeinclude', '**/.gitkeep',
];

const norm = (f) => String(f).replace(/\\/g, '/').replace(/^\.\/+/, '');
const dirGlob = (p) => `${norm(p).replace(/\/+$/, '')}/**`;

// The globs in force: the defaults and paths.evidence when set, plus paths.unchecked without its "!" entries.
export function uncheckedGlobs(config = {}) {
  const extra = Array.isArray(config.paths?.unchecked) ? config.paths.unchecked.map(String) : [];
  const evidence = config.paths?.evidence ? [dirGlob(config.paths.evidence)] : [];
  return [...new Set([...UNCHECKED_DEFAULTS, ...evidence, ...extra.filter((g) => !g.startsWith('!')).map(norm)])];
}
// The "!" entries of paths.unchecked: paths a check of the project reads, even inside a default.
export function checkedGlobs(config = {}) {
  return (Array.isArray(config.paths?.unchecked) ? config.paths.unchecked.map(String) : []).filter((g) => g.startsWith('!')).map((g) => norm(g.slice(1)));
}

// A glob without a slash would match the base name anywhere (glob.mjs); here it names a file at the root.
const hit = (globs, f) => globs.some((g) => (g.includes('/') ? matches(g, f) : f === g));
export function isUnchecked(config, file) {
  const f = norm(file);
  return hit(uncheckedGlobs(config), f) && !hit(checkedGlobs(config), f);
}

// True when every file is one no check reads (an empty list is not: nothing changed is not "only tooling").
export function onlyUnchecked(config, files) {
  return files.length > 0 && files.every((f) => isUnchecked(config, f));
}

// Whether a fullCheck item reads the whole repository, agent tooling and plugin state included: any formatter (prettier,
// oxfmt, biome, dprint, markdownlint, gofmt, rustfmt, black, or any run with the word "format" or "fmt", such as
// `nx format:check`), a linter given the whole tree (`eslint .`, `oxlint` with no path), or a lint or format run
// through a task runner that names no project and no build, test or e2e target (`pnpm lint`, `nx run-many -t lint`).
// `prettier --check .` flags .claude/settings.json, so such an item is never carried over a change of those paths:
// it runs again, alone, while build, test and e2e carry (carryPlan in checks/full-check.mjs).
const FORMATTER = /(?<![\w-])(?:prettier|oxfmt|biome|dprint|markdownlint|clang-format|gofmt|rustfmt|black|format|fmt)(?![\w])/i;
const FORMAT_WORD = /(?<![\w-])(?:format|fmt)/i;
const LINTER = /(?<![\w-])(?:eslint|oxlint|stylelint)(?![\w-])([^&|;]*)/i;
const NAMES_PROJECT = /(?:^|\s)(?:-p|--projects?)(?:=|\s)|\bnx\s+(?:run\s+)?[^\s:-][^\s:]*:[\w:-]+|\bnx\s+lint\s+[^-\s]/;
const OTHER_TARGET = /\b(?:build|test|tests|e2e|typecheck|type-check|tsc|vitest|jest|playwright|cypress|storybook)\b/i;
export function readsWholeRepo(run) {
  const r = String(run || '');
  if (FORMATTER.test(r) || FORMAT_WORD.test(r)) return true;
  const l = r.match(LINTER);
  if (l) {
    const args = l[1].trim().split(/\s+/).filter((a) => a && !a.startsWith('-'));
    return !args.length || args.some((a) => a === '.' || a === './' || a.startsWith('*'));
  }
  return /(?<![\w-])lint(?![\w-])/i.test(r) && !NAMES_PROJECT.test(r) && !OTHER_TARGET.test(r);
}

// Whether an earlier full-check pass may stand for a file: unchecked, not .zero-friction/config.json (it lists the
// checks), not one end of a `mirror` (push.mjs holds the copy, and a project's check may validate it), and not named
// in the run line of a fullCheck item (a check given .claude/skills reads it). The items that read the whole
// repository (readsWholeRepo) are left out of `runs` here: carryPlan runs them again on such a change instead of
// running everything.
export function carriesOver(config, file, runs = []) {
  const f = norm(file);
  // The project file names the checks themselves: a change there is never carried.
  if (f === '.zero-friction/config.json' || !isUnchecked(config, f)) return false;
  for (const m of config.mirror || []) for (const end of [m.from, m.to]) if (end && (f === norm(end) || f.startsWith(`${norm(end).replace(/\/+$/, '')}/`))) return false;
  const top = f.split('/')[0];
  return !runs.filter((r) => !readsWholeRepo(r)).some((r) => String(r).includes(f) || (top !== f && String(r).includes(top)));
}
