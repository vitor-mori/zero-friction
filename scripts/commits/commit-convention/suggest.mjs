// A suggestion for a project with no convention or no changelog tool, from what it is.
import { exists } from './repo-files.mjs';

export function recommend(root, config = {}, resolved) {
  const out = [];
  const nx = exists(root, 'nx.json');
  const libs = (config.projects || []).filter((p) => p.type === 'library').length;
  const host = config.gitHost?.kind || 'none';
  const has = (n) => resolved.tools.some((t) => t.name === n);
  if (resolved.convention === 'none') out.push({ what: 'Conventional Commits for messages and PR titles', why: 'tools can then version and write the changelog from history', cost: 'a habit; the plugin writes the messages in it' });
  if (resolved.convention === 'conventional' && !has('commitlint') && !has('commitizen-py') && !resolved.prTitle.length) out.push({ what: nx ? 'commitlint with @commitlint/config-conventional and @commitlint/config-nx-scopes, run on the PR title in the pipeline' : 'commitlint with @commitlint/config-conventional, run on the PR title in the pipeline', why: 'with squash merges the PR title becomes the commit on the base branch, and nothing checks it now', cost: 'two dev dependencies and one pipeline step' });
  if (resolved.source === 'none' || (resolved.source === 'buffer' && libs)) {
    if (nx) out.push({ what: 'Nx Release (`release` in nx.json) with projectsRelationship "independent", conventionalCommits and projectChangelogs', why: 'one changelog and version per library from the commits that touched it, with no extra tool', cost: 'release config and a release job; the buffer changelog is kept or retired by the person' });
    else if (host === 'github') out.push({ what: 'release-please', why: 'each release is a pull request to review, and it works with squash merges', cost: 'one config file and one GitHub Action' });
    else out.push({ what: 'git-cliff or Commitizen (Python) `cz bump --changelog`', why: 'writes the changelog from the commits on any git host', cost: 'one config file and one release step' });
  }
  if (resolved.source === 'commits' && libs) out.push({ what: nx ? 'Nx version plans for changes users must read about' : 'changesets for changes users must read about', why: 'messages written for developers make poor release notes; a change file is written for users', cost: 'one small file per user-facing change' });
  return out;
}
