#!/usr/bin/env node
// Says whether a file or a name was already in the last release, so the agent knows if changing it can break
// someone (released: a breaking change, base rule 4) or not (added since the last release: change it freely).
// The release is the newest tag reachable from HEAD that matches changelog.tagPattern ({project} is the project's
// name, such as "{project}@*" for Nx Release with independent versions); without a pattern, the newest tag.
// Usage: published.mjs <path...> [--symbol <name>] [--project <name>] [--tag <tag>] [--json]
// Exit: 0 answered, 2 usage, 3 no release tag found.
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, projectFor } from '../lib/config.mjs';
import { tryGit } from '../lib/run.mjs';

export function releaseTag(root, config, project) {
  const pattern = (config.changelog?.tagPattern || '').replaceAll('{project}', project || '*');
  return tryGit(['describe', '--tags', '--abbrev=0', ...(pattern ? ['--match', pattern] : []), 'HEAD'], root);
}

// { tag, items: [{ path?, symbol?, released }] } for files (by path) and, with a symbol, where the name appeared.
export function published(root, config, { paths = [], symbol = '', project = '', tag = '' } = {}) {
  const proj = project || (paths[0] ? projectFor(config, paths[0])?.name : '') || '';
  const t = tag || releaseTag(root, config, proj);
  if (!t) return { tag: null, project: proj, items: [] };
  const items = [];
  for (const p of paths) {
    const item = { path: p, released: tryGit(['cat-file', '-e', `${t}:${p}`], root) !== null };
    if (symbol) item.symbolReleased = item.released && tryGit(['grep', '-q', '-w', '-F', symbol, t, '--', p], root) !== null;
    items.push(item);
  }
  if (symbol && !paths.length) {
    const hits = (tryGit(['grep', '-l', '-w', '-F', symbol, t], root) || '').split('\n').filter(Boolean).map((l) => l.replace(`${t}:`, ''));
    items.push({ symbol, released: hits.length > 0, files: hits.slice(0, 20) });
  }
  return { tag: t, project: proj, items };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const str = (v) => (typeof v === 'string' ? v : '');
  if (!_.length && !str(flags.symbol)) { console.error('Usage: published.mjs <path...> [--symbol <name>] [--project <name>] [--tag <tag>] [--json]'); process.exit(2); }
  const { root, config } = loadConfig();
  const r = published(root, config, { paths: _, symbol: str(flags.symbol), project: str(flags.project), tag: str(flags.tag) });
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else if (!r.tag) console.log(`No release tag found${config.changelog?.tagPattern ? ` for ${config.changelog.tagPattern}` : ''}: nothing was released yet, or the tags are not fetched (git fetch --tags).`);
  else for (const i of r.items) {
    if (i.path) console.log(`${i.path}: ${i.released ? `in ${r.tag}` : `not in ${r.tag} (added since)`}${'symbolReleased' in i ? `; ${flags.symbol} ${i.symbolReleased ? 'released' : 'not released'}` : ''}`);
    else console.log(`${i.symbol}: ${i.released ? `in ${r.tag} (${i.files.join(', ')})` : `not in ${r.tag}`}`);
  }
  process.exit(r.tag ? 0 : 3);
}
