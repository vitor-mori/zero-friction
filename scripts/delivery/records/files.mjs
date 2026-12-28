// Paths and file kinds the record producers share.
import fs from 'node:fs';
import path from 'node:path';
import { tryGit } from '../../lib/run.mjs';

export const norm = (p) => String(p).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
export const RECORD = /(^|\/)(CHANGELOG|CHANGES|RELEASE-SUMMARY)\.md$/i;
export const TEST = /\.(spec|test|stories)\.[cm]?[jt]sx?$|(^|\/)(__tests__|e2e)\//;
export const WORKSPACE = /^(nx\.json|package\.json|pnpm-workspace\.yaml|tsconfig(\.[\w-]+)?\.json|angular\.json|\.github\/workflows\/.+|bitbucket-pipelines\.yml|\.gitlab-ci\.yml|azure-pipelines\.yml|Jenkinsfile|turbo\.json|lerna\.json)$/;

// The files under `dir` that `pick` keeps, skipping node_modules, .git and retired specs.
export function walk(dir, pick, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['node_modules', '.git', '_retired'].includes(e.name)) walk(p, pick, out); }
    else if (pick(p)) out.push(p);
  }
  return out;
}
export const rel = (root, p) => norm(path.relative(root, p));

// The files of `list` that git does not track yet: they have no diff, so their lines are read whole.
export function untrackedOf(root, list) {
  return new Set((tryGit(['ls-files', '--others', '--exclude-standard', '--', ...list], root) || '').split('\n').filter(Boolean));
}
