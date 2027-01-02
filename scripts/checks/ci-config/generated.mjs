// Build and tool outputs that git tracks: they change with every build, show in every diff and conflict on merges.
import { tryGit } from '../../lib/run.mjs';

export const GENERATED = [
  { name: '*.tsbuildinfo', test: (f) => /\.tsbuildinfo$/.test(f) },
  { name: 'dist/', test: (f) => /(^|\/)dist\//.test(f) },
  { name: 'coverage/', test: (f) => /(^|\/)coverage\//.test(f) },
  { name: '.nx/cache/', test: (f) => /(^|\/)\.nx\/(cache|workspace-data)\//.test(f) },
  { name: 'out-tsc/', test: (f) => /(^|\/)out-tsc\//.test(f) },
  { name: '.angular/cache/', test: (f) => /(^|\/)\.angular\/cache\//.test(f) },
  { name: '.turbo/', test: (f) => /(^|\/)\.turbo\//.test(f) },
  { name: 'storybook-static/', test: (f) => /(^|\/)storybook-static\//.test(f) },
  { name: 'node_modules/', test: (f) => /(^|\/)node_modules\//.test(f) },
];

export function generatedFindings(root, files = null) {
  // Test fixtures keep outputs on purpose (a storybook-static index a test reads).
  const fixture = (f) => /(^|\/)(fixtures|__fixtures__|testdata|test\/data)\//.test(f);
  const tracked = (files ?? (tryGit(['ls-files', '-z'], root) || '').split('\0').filter(Boolean)).filter((f) => !fixture(f));
  const out = [];
  for (const g of GENERATED) {
    const hit = tracked.filter(g.test);
    if (!hit.length) continue;
    const shown = hit.slice(0, 3).join(', ') + (hit.length > 3 ? `, … (${hit.length} files)` : '');
    out.push({ kind: 'tracked output', file: hit[0], what: `git tracks ${g.name} output: ${shown}`, fix: `\`git rm -r --cached\` them and add \`${g.name}\` to .gitignore (keep one only when something reads it from the repository, such as a published action's dist/)` });
  }
  return out;
}
