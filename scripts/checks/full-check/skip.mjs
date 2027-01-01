// Which items a failure makes pointless: after a build fails, the items that need what it builds (tests, e2e,
// coverage, Storybook) would fail for the same reason, or pass on a stale build. On one monorepo, e2e still ran for
// minutes after the build had failed. Lint, type checks, format and validation do not need the build: they still run,
// so one run shows every failure the person has to fix. `--keep-going` runs everything.
const BUILD = /(?<![\w-])build(?![\w])/i;
const NEEDS_BUILD = /(?<![\w-])(?:test|tests|e2e|coverage|storybook|test-storybook|vitest|jest|playwright|cypress)(?![\w])/i;

const text = (x) => `${x.name || ''} ${x.run || ''}`;

// The build item whose failure skips `item`, or null.
export function skippedBy(item, failed) {
  if (!NEEDS_BUILD.test(text(item))) return null;
  return failed.find((f) => BUILD.test(text(f))) || null;
}
