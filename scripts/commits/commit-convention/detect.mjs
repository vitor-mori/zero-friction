// What the repository uses, by its files and history: commit and release tools, the hooks and pipelines that check a
// message, a changelog edited as changes land, and how far recent commits follow Conventional Commits.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { read, json, exists, firstOf } from './repo-files.mjs';
import { HEADER } from './settings.mjs';

const COMMITLINT = ['commitlint.config.js', 'commitlint.config.cjs', 'commitlint.config.mjs', 'commitlint.config.ts', 'commitlint.config.cts', 'commitlint.config.mts', '.commitlintrc', '.commitlintrc.json', '.commitlintrc.yaml', '.commitlintrc.yml', '.commitlintrc.js', '.commitlintrc.cjs', '.commitlintrc.mjs', '.commitlintrc.ts'];
const CZ_PY = ['.cz.toml', 'cz.toml', '.cz.yaml', 'cz.yaml'];
const SEMREL = ['.releaserc', '.releaserc.json', '.releaserc.yaml', '.releaserc.yml', '.releaserc.js', '.releaserc.cjs', '.releaserc.mjs', 'release.config.js', 'release.config.cjs', 'release.config.mjs'];
const VERSIONRC = ['.versionrc', '.versionrc.json', '.versionrc.js'];

function deps(pkg) { return { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) }; }

export function gitLog(root, n = 50) {
  try {
    const out = execFileSync('git', ['log', `-${n}`, '--no-merges', '--format=%s'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\n').map((s) => s.trim()).filter(Boolean);
  } catch { return []; }
}

// What the repository uses, by its files. Each tool has a role: prompt (helps write the message), lint
// (rejects a bad one), version (bumps versions), changelog (writes CHANGELOG.md), notes (change files).
export function detectTools(root) {
  const pkg = json(root, 'package.json');
  const d = deps(pkg);
  const tools = [];
  const add = (name, file, roles, extra = {}) => tools.push({ name, file, roles, ...extra });

  // commitizen: the npm cz-cli only prompts; Commitizen (Python) also bumps and writes the changelog.
  const czJson = firstOf(root, ['.cz.json', 'cz.json']);
  const czPy = firstOf(root, CZ_PY) || (/\[tool\.commitizen\]/.test(read(root, 'pyproject.toml') || '') ? 'pyproject.toml' : null);
  const czJs = pkg?.config?.commitizen ? 'package.json' : exists(root, '.czrc') ? '.czrc' : null;
  const jsHint = !!(czJs || d.commitizen || d['cz-git'] || d['cz-conventional-changelog'] || d['cz-customizable']);
  if (czJs || (czJson && jsHint)) {
    const adapter = pkg?.config?.commitizen?.path || json(root, '.czrc')?.path || (czJson && json(root, czJson)?.path) || '';
    add('commitizen-js', czJs || czJson, ['prompt'], { adapter: String(adapter).replace(/^\.\/node_modules\//, '') });
  }
  if (czPy || (czJson && !jsHint)) add('commitizen-py', czPy || czJson, ['prompt', 'lint', 'version', 'changelog']);

  const cl = firstOf(root, COMMITLINT) || (pkg?.commitlint ? 'package.json' : null);
  if (cl) {
    const text = cl === 'package.json' ? JSON.stringify(pkg.commitlint) : read(root, cl) || '';
    add('commitlint', cl, ['lint'], { extends: ['config-conventional', 'config-nx-scopes', 'config-angular', 'config-lerna-scopes', 'config-pnpm-scopes'].filter((x) => text.includes(x)) });
  }

  const nx = json(root, 'nx.json');
  if (nx?.release) {
    const r = nx.release;
    const conventional = !!(r.version?.conventionalCommits || r.conventionalCommits || r.version?.generatorOptions?.currentVersionResolver === 'conventional-commits' || r.version?.specifierSource === 'conventional-commits');
    add('nx-release', 'nx.json', ['version', 'changelog'], {
      conventional, versionPlans: !!r.versionPlans, independent: r.projectsRelationship === 'independent',
      projectChangelogs: !!r.changelog?.projectChangelogs, workspaceChangelog: r.changelog?.workspaceChangelog !== false,
      renderer: r.changelog?.projectChangelogs?.renderer || r.changelog?.workspaceChangelog?.renderer || '',
    });
  }
  if (exists(root, '.changeset/config.json')) add('changesets', '.changeset/config.json', ['notes', 'version', 'changelog']);
  const rp = firstOf(root, ['release-please-config.json', '.release-please-manifest.json']);
  if (rp) add('release-please', rp, ['version', 'changelog']);
  const sr = firstOf(root, SEMREL) || (pkg?.release ? 'package.json' : null);
  if (sr) add('semantic-release', sr, ['version', 'changelog']);
  if (exists(root, 'cliff.toml')) add('git-cliff', 'cliff.toml', ['changelog']);
  const vr = firstOf(root, VERSIONRC) || (pkg?.['standard-version'] || pkg?.['commit-and-tag-version'] ? 'package.json' : null);
  if (vr || d['standard-version'] || d['commit-and-tag-version']) add(d['standard-version'] ? 'standard-version' : 'commit-and-tag-version', vr || 'package.json', ['version', 'changelog'], d['standard-version'] ? { deprecated: true } : {});
  const ri = firstOf(root, ['.release-it.json', '.release-it.js', '.release-it.yaml']) || (pkg?.['release-it'] ? 'package.json' : null);
  if (ri) add('release-it', ri, ['version']);
  if (d['conventional-changelog-cli'] || d['conventional-changelog']) add('conventional-changelog', 'package.json', ['changelog'], d['conventional-changelog-cli'] ? { deprecated: true } : {});

  // Where the message is enforced.
  const hooks = [];
  for (const h of ['commit-msg', 'prepare-commit-msg']) if (exists(root, `.husky/${h}`)) hooks.push({ hook: h, file: `.husky/${h}`, runs: (read(root, `.husky/${h}`) || '').match(/commitlint|cz\b|commitizen|git-cz/)?.[0] || '' });
  const lefthook = firstOf(root, ['lefthook.yml', 'lefthook.yaml', '.lefthook.yml']);
  if (lefthook && /commit-msg:/.test(read(root, lefthook) || '')) hooks.push({ hook: 'commit-msg', file: lefthook, runs: 'lefthook' });
  if (/commitizen|conventional-pre-commit|commitlint/.test(read(root, '.pre-commit-config.yaml') || '')) hooks.push({ hook: 'commit-msg', file: '.pre-commit-config.yaml', runs: 'pre-commit' });

  const prTitle = [];
  const wf = path.join(root, '.github', 'workflows');
  if (fs.existsSync(wf)) for (const f of fs.readdirSync(wf)) {
    const t = read(root, `.github/workflows/${f}`) || '';
    if (/action-semantic-pull-request|commitlint[^\n]*(title|pull_request)/i.test(t)) prTitle.push(`.github/workflows/${f}`);
  }
  if (/commitlint/.test(read(root, 'bitbucket-pipelines.yml') || '')) prTitle.push('bitbucket-pipelines.yml');

  return { tools, hooks, prTitle };
}

// A changelog that people edit as they go: an "Unreleased" section (Keep a Changelog) or a buffer file.
export function detectBuffer(root, config = {}) {
  const found = [];
  const candidates = ['CHANGELOG.md', 'CHANGES.md', ...(config.projects || []).flatMap((p) => p.path ? [`${p.path}/CHANGELOG.md`, `${p.path}/CHANGES.md`] : [])];
  for (const rel of [...new Set(candidates)]) {
    const t = read(root, rel);
    if (t == null) continue;
    const unreleased = /^#{1,3}\s*\[?(unreleased|não lançado|nao lancado|próxima versão|next)\]?/im.test(t);
    found.push({ file: rel, unreleased, buffer: /CHANGES\.md$/.test(rel) });
  }
  return found;
}

export function conformity(subjects) {
  const matching = subjects.filter((s) => HEADER.test(s)).length;
  return { checked: subjects.length, matching, rate: subjects.length ? Math.round((matching / subjects.length) * 100) / 100 : 0 };
}

// The types Nx Release knows, when nx.json lists its own (custom types such as "improve").
export function nxTypes(root) {
  const t = json(root, 'nx.json')?.release?.conventionalCommits?.types;
  return t && typeof t === 'object' ? Object.keys(t) : [];
}
