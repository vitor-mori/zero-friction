// GitHub Actions workflows: a workflow run on both push (to any branch) and pull_request runs twice for each commit
// pushed to a pull request's branch, and one with no concurrency group keeps every superseded run going.
import fs from 'node:fs';
import path from 'node:path';
import { yamlTree, child } from './yaml-lines.mjs';

const EVENTS = ['push', 'pull_request', 'pull_request_target'];

// { push: { filtered }, pull_request, ... } from the `on:` value, inline (`on: push`, `on: [push, pull_request]`,
// `on: { push: { branches: [main] } }`) or as a block.
export function triggers(tree) {
  const on = child(tree, 'on') || child(tree, 'true');
  const out = {};
  if (!on) return out;
  const v = on.value.trim();
  if (v && !v.startsWith('{')) {
    for (const e of v.replace(/^\[|\]$/g, '').split(',').map((x) => x.trim().replace(/^["']|["']$/g, ''))) if (e) out[e] = { filtered: false };
    return out;
  }
  if (v.startsWith('{')) {
    for (const e of EVENTS) {
      const at = new RegExp(`(^|[{,\\s])${e}\\s*:?`).exec(v);
      if (!at) continue;
      const rest = v.slice(at.index + at[0].length);
      // What follows the event up to the next event key: its own filters.
      const own = rest.split(new RegExp(`[,{\\s](${EVENTS.join('|')}|workflow_dispatch|schedule)\\s*:`))[0];
      out[e] = { filtered: /\b(branches|tags)(-ignore)?\s*:/.test(own) };
    }
    return out;
  }
  for (const c of on.children) out[c.key] = { filtered: c.children.some((f) => /^(branches|tags)(-ignore)?$/.test(f.key || '')), tagsOnly: c.children.some((f) => f.key === 'tags') && !c.children.some((f) => /^branches/.test(f.key || '')) };
  return out;
}

export function githubFindings(root) {
  const dir = path.join(root, '.github', 'workflows');
  let names = [];
  try { names = fs.readdirSync(dir).filter((f) => /\.ya?ml$/i.test(f)).sort(); } catch { return []; }
  const out = [];
  for (const name of names) {
    const file = `.github/workflows/${name}`;
    let text = '';
    try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch { continue; }
    const tree = yamlTree(text);
    const on = triggers(tree);
    const pr = on.pull_request || on.pull_request_target;
    if (on.push && !on.push.filtered && pr) {
      out.push({ kind: 'double runs', file, what: 'runs on push to every branch and on pull_request, so each commit pushed to a pull request runs it twice', fix: 'limit push to the default branch (`push: { branches: [main] }`) and let pull_request cover the rest' });
    }
    // A push on tags alone is a release or deploy: a newer push must not cancel it, so it needs no group.
    const runsOnCode = (on.push && !on.push.tagsOnly) || pr;
    const jobs = child(tree, 'jobs');
    const anyJobGroup = (jobs?.children || []).some((j) => child(j, 'concurrency'));
    if (runsOnCode && !child(tree, 'concurrency') && !anyJobGroup) {
      out.push({ kind: 'no concurrency', file, what: 'has no concurrency group, so a run superseded by a newer push keeps going', fix: 'add at the top level: `concurrency: { group: ${{ github.workflow }}-${{ github.ref }}, cancel-in-progress: ${{ github.event_name == \'pull_request\' }} }` (only pull requests cancel; a run on the default branch finishes)' });
    }
  }
  return out;
}
