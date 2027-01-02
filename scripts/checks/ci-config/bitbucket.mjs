// Bitbucket Pipelines: `default` runs on a push to any branch that has no pipeline of its own, and `pull-requests`
// runs again for the same commit when a pull request is open, so a commit to a pull request's branch runs twice.
import fs from 'node:fs';
import path from 'node:path';
import { yamlTree, child } from './yaml-lines.mjs';

export function bitbucketFindings(root) {
  const file = 'bitbucket-pipelines.yml';
  let text;
  try { text = fs.readFileSync(path.join(root, file), 'utf8'); } catch { return []; }
  const pipelines = child(yamlTree(text), 'pipelines');
  if (!pipelines) return [];
  if (child(pipelines, 'default') && child(pipelines, 'pull-requests')) {
    return [{ kind: 'double runs', file, what: 'has both a default pipeline (every branch push) and pull-requests, so each commit pushed to a pull request runs twice', fix: 'move the default steps under `branches: { main: ... }` and let pull-requests cover the other branches' }];
  }
  return [];
}
