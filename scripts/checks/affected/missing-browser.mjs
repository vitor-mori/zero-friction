// A browser-mode test run (Vitest browser mode, Playwright, Web Test Runner) that failed only because this machine has
// no browser installed: Playwright's launch error names the missing executable and the command that downloads it.
// Such a run says nothing about the code, and the PR pipeline, which installs its browsers, runs it; so before a push
// it counts as not run here, not as a failure that holds the push. Any sign of a real failure next to it (an assertion,
// an expectation, a type or reference error in the tests) keeps the run a failure.
export const NO_BROWSER = 'no browser here; runs in CI';

const SIGN = /Executable doesn't exist at|browserType\.launch|Please run the following command to download new browsers/i;
// The launch error's own lines: the sign, Playwright's boxed hint and its install command.
const LAUNCH = /Executable doesn't exist at|browserType\.launch|Please run the following command to download new browsers|playwright install|^\s*[║╔╚╟]/i;
const REAL = /AssertionError|\bexpected\b.+\bto (be|equal|have|contain|match|throw|deeply)|Expected:|Received:|\bTypeError\b|\bReferenceError\b|\bSyntaxError\b/;

export function missingBrowser(output) {
  const text = String(output || '');
  if (!SIGN.test(text)) return false;
  // The launch error's own lines are set apart before looking for a real failure.
  const rest = text.split(/\r?\n/).filter((l) => !LAUNCH.test(l)).join('\n');
  return !REAL.test(rest);
}
