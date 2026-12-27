#!/usr/bin/env node
// The project's commit convention and where its changelog comes from: what the repository already uses
// (commitizen, commitlint, Nx Release, changesets, release-please, semantic-release, git-cliff, a buffer
// changelog...), how far recent history follows Conventional Commits, and the settings in `commits` and
// `changelog` of the config (three layers; "auto" means "go by what the repository uses").
// Also checks a message against the convention and builds one, so commits and PR titles (the squash commit)
// follow it without a tool installed. Read-only: nothing here installs, commits or writes.
// Usage:
//   commit-convention.mjs detect [--json]
//   commit-convention.mjs check "<message>" | --file <path> [--json]
//   commit-convention.mjs message --type <t> --subject "<text>" [--scope <s>] [--body "<text>"] [--breaking "<what breaks>"] [--issue <KEY>] [--changes "feat:text;fix:text"]
//   commit-convention.mjs scopes
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';

export const PRESET_TYPES = ['feat', 'fix', 'perf', 'refactor', 'docs', 'style', 'test', 'build', 'ci', 'chore', 'revert'];
export const HEADER = /^(?<type>[a-z][a-z0-9-]*)(?:\((?<scope>[^()\r\n]+)\))?(?<bang>!)?: (?<subject>\S.*)$/;

const read = (root, rel) => { try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch { return null; } };
const json = (root, rel) => { const t = read(root, rel); if (t == null) return null; try { return JSON.parse(t); } catch { return null; } };
const exists = (root, rel) => fs.existsSync(path.join(root, rel));
const firstOf = (root, list) => list.find((f) => exists(root, f)) || null;

const COMMITLINT = ['commitlint.config.js', 'commitlint.config.cjs', 'commitlint.config.mjs', 'commitlint.config.ts', 'commitlint.config.cts', 'commitlint.config.mts', '.commitlintrc', '.commitlintrc.json', '.commitlintrc.yaml', '.commitlintrc.yml', '.commitlintrc.js', '.commitlintrc.cjs', '.commitlintrc.mjs', '.commitlintrc.ts'];
const CZ_PY = ['.cz.toml', 'cz.toml', '.cz.yaml', 'cz.yaml'];
const SEMREL = ['.releaserc', '.releaserc.json', '.releaserc.yaml', '.releaserc.yml', '.releaserc.js', '.releaserc.cjs', '.releaserc.mjs', 'release.config.js', 'release.config.cjs', 'release.config.mjs'];
const VERSIONRC = ['.versionrc', '.versionrc.json', '.versionrc.js'];

function deps(pkg) { return { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) }; }

function gitLog(root, n = 50) {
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

export function settingsOf(config = {}) {
  const c = config.commits || {};
  const l = config.changelog || {};
  return {
    convention: ['auto', 'conventional', 'none'].includes(c.convention) ? c.convention : 'auto',
    types: Array.isArray(c.types) && c.types.length ? c.types : PRESET_TYPES,
    scopes: ['auto', 'projects', 'any', 'none', 'list'].includes(c.scopes) ? c.scopes : 'auto',
    scopeList: Array.isArray(c.scopeList) ? c.scopeList : [],
    projectScopes: ['none', 'libraries', 'all'].includes(c.projectScopes) ? c.projectScopes : 'none',
    requireScope: c.requireScope === true,
    maxHeader: Number.isInteger(c.maxHeader) && c.maxHeader >= 20 ? c.maxHeader : 100,
    issueKey: ['footer', 'subject', 'scope', 'none'].includes(c.issueKey) ? c.issueKey : 'footer',
    issueFooter: typeof c.issueFooter === 'string' && c.issueFooter ? c.issueFooter : 'Refs',
    language: typeof c.language === 'string' ? c.language : '',
    breaking: ['both', 'bang', 'footer', 'type'].includes(c.breaking) ? c.breaking : 'both',
    breakingType: typeof c.breakingType === 'string' && c.breakingType ? c.breakingType : 'breaking',
    changeLines: typeof c.changeLines === 'string' ? c.changeLines : '',
    changeLinesOrder: c.changeLinesOrder === 'types' ? 'types' : 'any',
    changeLinesFirst: c.changeLinesFirst === true,
    forbidFooters: Array.isArray(c.forbidFooters) ? c.forbidFooters : [],
    landing: ['squash', 'single', 'merge'].includes(c.landing) ? c.landing : 'squash',
    command: typeof c.command === 'string' ? c.command : '',
    check: typeof c.check === 'string' ? c.check : '',
    changelogSource: ['auto', 'commits', 'files', 'buffer', 'none'].includes(l.source) ? l.source : 'auto',
    changelogTool: typeof l.tool === 'string' ? l.tool : '',
    preview: typeof l.preview === 'string' ? l.preview : '',
  };
}

// The convention and changelog source in effect: the config when it says so, otherwise what the repository shows.
export function resolve(root, config = {}) {
  const s = settingsOf(config);
  const found = detectTools(root);
  const buffers = detectBuffer(root, config);
  const conf = conformity(gitLog(root));
  const names = found.tools.map((t) => t.name);
  const conventionalTool = found.tools.some((t) => ['commitizen-js', 'commitizen-py', 'commitlint', 'changesets', 'release-please', 'semantic-release', 'git-cliff', 'commit-and-tag-version', 'standard-version', 'conventional-changelog'].includes(t.name) || (t.name === 'nx-release' && t.conventional));
  let convention = s.convention;
  let why = 'set in the config';
  if (convention === 'auto') {
    if (conventionalTool) { convention = 'conventional'; why = `the repository uses ${names.join(', ')}`; }
    else if (conf.checked >= 10 && conf.rate >= 0.6) { convention = 'conventional'; why = `${conf.matching} of the last ${conf.checked} commits follow it`; }
    else { convention = 'none'; why = conf.checked ? `no commit tool, and ${conf.matching} of the last ${conf.checked} commits follow Conventional Commits` : 'no commit tool and no history'; }
  }
  let source = s.changelogSource; let tool = s.changelogTool; let sourceWhy = 'set in the config';
  if (source === 'auto') {
    const nx = found.tools.find((t) => t.name === 'nx-release');
    const files = found.tools.find((t) => t.name === 'changesets') || (nx?.versionPlans ? nx : null);
    const gen = found.tools.find((t) => t.roles.includes('changelog') && t.name !== 'changesets' && !(t.name === 'nx-release' && t.versionPlans));
    const buffer = buffers.find((b) => b.unreleased || b.buffer);
    if (files) { source = 'files'; tool = files.name === 'nx-release' ? 'nx-version-plans' : files.name; sourceWhy = `${files.file} keeps one change file per change`; }
    else if (gen) { source = 'commits'; tool = gen.name; sourceWhy = `${gen.file} generates the changelog from the commits`; }
    else if (buffer) { source = 'buffer'; tool = ''; sourceWhy = `${buffer.file} is edited as changes land`; }
    else { source = buffers.length ? 'buffer' : 'none'; sourceWhy = buffers.length ? `${buffers[0].file} exists` : 'no changelog found'; }
  }
  const extra = !(config.commits?.types || []).length ? nxTypes(root).filter((t) => !s.types.includes(t)) : [];
  const settings = extra.length ? { ...s, types: [...s.types, ...extra] } : s;
  return { convention, why, source, tool, sourceWhy, settings, ...found, buffers, conformity: conf };
}

// The scopes a message may use: the workspace's project names when the config says "projects", or when it
// says "auto" and commitlint restricts scopes to Nx projects; a list; or any.
export function scopesFor(config = {}, resolved) {
  const s = settingsOf(config);
  const projects = (config.projects || []).filter((p) => p.name && (s.projectScopes === 'all' || (s.projectScopes === 'libraries' && p.type === 'library'))).map((p) => p.name);
  if (s.scopes === 'list') return [...new Set([...s.scopeList, ...projects])];
  const nxScopes = resolved?.tools?.some((t) => t.name === 'commitlint' && t.extends?.includes('config-nx-scopes'));
  if (s.scopes === 'projects' || (s.scopes === 'auto' && nxScopes)) return (config.projects || []).map((p) => p.name).filter(Boolean);
  return [];
}

// Checks one commit message (or PR title) against the convention in effect. Returns the problems found.
export function checkMessage(message, { convention = 'conventional', settings = settingsOf({}), scopes = [] } = {}) {
  const text = String(message || '').replace(/\r\n/g, '\n').replace(/^#.*\n?/gm, '').trim();
  const errors = [];
  if (!text) return ['the message is empty'];
  const [header, second, ...rest] = text.split('\n');
  if (header.length > settings.maxHeader) errors.push(`the first line has ${header.length} characters; keep it to ${settings.maxHeader}`);
  if (second !== undefined && second.trim() !== '') errors.push('leave a blank line between the first line and the body');
  if (convention !== 'conventional') return errors;
  const m = HEADER.exec(header);
  if (!m) { errors.push('the first line should read "type(scope): subject", such as "fix(select): keep the value when options reload"'); return errors; }
  const { type, scope, bang, subject } = m.groups;
  if (!settings.types.includes(type)) errors.push(`"${type}" is not one of the types: ${settings.types.join(', ')}`);
  if (settings.scopes === 'none' && scope) errors.push('this project does not use scopes');
  if (settings.requireScope && !scope) errors.push('a scope is required');
  if (scope && scopes.length) for (const s of scope.split(/[,/]\s*/)) if (!scopes.includes(s.trim())) errors.push(`"${s.trim()}" is not a known scope: ${scopes.slice(0, 15).join(', ')}${scopes.length > 15 ? ', …' : ''}`);
  if (/\.$/.test(subject)) errors.push('no full stop at the end of the subject');
  const body = rest.join('\n');
  const footer = /^BREAKING[ -]CHANGE:/m.test(body);
  if (settings.breaking === 'type') {
    if (bang) errors.push(`this project marks a breaking change with the type "${settings.breakingType}", not "!"`);
    if (footer) errors.push(`this project marks a breaking change with the type "${settings.breakingType}", not a BREAKING CHANGE footer`);
  } else {
    if (bang && settings.breaking === 'footer') errors.push('this project marks a breaking change with the BREAKING CHANGE footer, not "!"');
    if (footer && settings.breaking === 'bang') errors.push('this project marks a breaking change with "!", not a footer');
    if (/^BREAKING[ -]CHANGE:\s*$/m.test(body)) errors.push('BREAKING CHANGE: needs the description on the same line');
    if (/^breaking[ -]change:/im.test(body) && !footer) errors.push('write the footer as "BREAKING CHANGE:" in capitals, or tools miss it');
    if (bang && !footer && !body.trim()) errors.push('"!" marks a breaking change: say in the body what breaks and how to migrate');
  }
  for (const f of settings.forbidFooters) if (new RegExp(`^${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`, 'im').test(body)) errors.push(`this project does not allow a "${f}:" footer`);
  if (settings.changeLines) {
    const re = changeLineRegex(settings.changeLines);
    const lines = body.split('\n').filter((l) => re.test(l));
    // A line that starts like a change line but does not parse (a broken type) would be dropped by the renderer.
    const prefix = settings.changeLines.split('{type}')[0].trim();
    if (prefix) for (const l of body.split('\n')) if (l.trim().startsWith(prefix) && !re.test(l)) errors.push(`"${l.trim().slice(0, 60)}" starts like a change line but does not read as "${settings.changeLines}"`);
    if (!lines.length) errors.push(`list each change in the body as "${settings.changeLines.replace('{type}', 'type').replace('{text}', 'what changed')}"`);
    for (const l of lines) { const t = re.exec(l).groups.type; if (!settings.types.includes(t)) errors.push(`"${t}" in "${l.trim()}" is not one of the types`); }
    if (lines.length && settings.changeLinesFirst) {
      const firstText = body.split('\n').find((l) => l.trim());
      if (firstText !== undefined && !re.test(firstText)) errors.push('the change lines come first in the body, right after the blank line under the first line');
      else {
      const block = body.split('\n').filter((l) => l.trim());
      const lastLine = block.findIndex((l) => !re.test(l));
      if (lastLine >= 0 && block.slice(lastLine).some((l) => re.test(l))) errors.push('keep the change lines together, before any other text');
      }
    }
    if (settings.changeLinesOrder === 'types') {
      const rank = lines.map((l) => settings.types.indexOf(re.exec(l).groups.type));
      const bad = rank.findIndex((r, i) => i > 0 && r >= 0 && rank[i - 1] > r);
      if (bad > 0) errors.push(`order the change lines by type as listed (${settings.types.join(', ')}): "${lines[bad].trim()}" comes before "${lines[bad - 1].trim()}"`);
    }
  }
  return errors;
}

// "- [{type}] {text}" as a pattern with named groups.
export function changeLineRegex(template) {
  const esc = String(template).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('\\{type\\}', '(?<type>[a-z][a-z0-9-]*)').replace('\\{text\\}', '(?<text>\\S.*)');
  return new RegExp(`^\\s*${esc}\\s*$`);
}

const rankOf = (settings, t) => { const i = settings.types.indexOf(t); return i < 0 ? settings.types.length : i; };

export function buildMessage({ type, scope = '', subject, body = '', breaking = '', issue = '', changes = [] }, { convention = 'conventional', settings = settingsOf({}) } = {}) {
  let sc = scope;
  if (breaking && settings.breaking === 'type') type = settings.breakingType;
  const bang = breaking && ['both', 'bang'].includes(settings.breaking);
  const footerBreak = breaking && ['both', 'footer'].includes(settings.breaking);
  const ordered = settings.changeLinesOrder === 'types' ? [...changes].sort((a, b) => rankOf(settings, a.type) - rankOf(settings, b.type)) : changes;
  const list = settings.changeLines ? ordered.map((c) => settings.changeLines.replace('{type}', c.type).replace('{text}', c.text)) : [];
  let subj = String(subject || '').trim().replace(/\.$/, '');
  if (issue && settings.issueKey === 'scope' && !sc) sc = issue;
  if (issue && settings.issueKey === 'subject') subj = `${issue} ${subj}`;
  const header = convention === 'conventional' ? `${type}${sc ? `(${sc})` : ''}${bang ? '!' : ''}: ${subj}` : subj;
  const parts = [header];
  if (list.length) parts.push('', ...list);
  if (body) parts.push('', String(body).trim());
  if (breaking && !footerBreak && !bang) parts.push('', String(breaking).trim());
  const footers = [];
  if (footerBreak) footers.push(`BREAKING CHANGE: ${String(breaking).trim()}`);
  if (issue && settings.issueKey === 'footer') footers.push(`${settings.issueFooter}: ${issue}`);
  if (footers.length) parts.push('', ...footers);
  return parts.join('\n') + '\n';
}

// A suggestion for a project with no convention or no changelog tool, from what it is.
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

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const cmd = _[0];
  const { root, config } = loadConfig();
  const r = resolve(root, config);
  const scopes = scopesFor(config, r);
  const str = (v) => (typeof v === 'string' ? v : '');
  if (cmd === 'detect') {
    const rec = recommend(root, config, r);
    if (flags.json) { console.log(JSON.stringify({ ...r, scopes, recommend: rec }, null, 2)); process.exit(0); }
    console.log(`convention: ${r.convention} (${r.why})`);
    console.log(`changelog: ${r.source}${r.tool ? ` via ${r.tool}` : ''} (${r.sourceWhy})`);
    for (const t of r.tools) console.log(`tool: ${t.name} in ${t.file} (${t.roles.join(', ')})${t.adapter ? `, adapter ${t.adapter}` : ''}${t.deprecated ? ', deprecated' : ''}`);
    for (const h of r.hooks) console.log(`hook: ${h.hook} in ${h.file}${h.runs ? ` runs ${h.runs}` : ''}`);
    for (const p of r.prTitle) console.log(`PR title checked in ${p}`);
    console.log(`history: ${r.conformity.matching}/${r.conformity.checked} recent commits follow Conventional Commits`);
    if (scopes.length) console.log(`scopes: ${scopes.join(', ')}`);
    for (const x of rec) console.log(`suggest: ${x.what}. Why: ${x.why}. Cost: ${x.cost}.`);
  } else if (cmd === 'check') {
    const msg = flags.file ? fs.readFileSync(path.resolve(str(flags.file)), 'utf8') : _.slice(1).join(' ');
    const errors = checkMessage(msg, { convention: r.convention, settings: r.settings, scopes });
    if (flags.json) console.log(JSON.stringify({ convention: r.convention, ok: !errors.length, errors }, null, 2));
    else console.log(errors.length ? errors.map((e) => `- ${e}`).join('\n') : `ok (${r.convention === 'conventional' ? 'Conventional Commits' : 'no convention: length and layout only'})`);
    process.exit(errors.length ? 1 : 0);
  } else if (cmd === 'message') {
    if (!str(flags.subject) || (r.convention === 'conventional' && !str(flags.type))) { console.error('Usage: commit-convention.mjs message --type <t> --subject "..." [--scope s] [--body "..."] [--breaking "..."] [--issue KEY]'); process.exit(2); }
    // A ";" separates changes only before "<type>:", so a ";" inside one change's text stays in it.
    const changes = str(flags.changes).split(/;\s*(?=[a-z][a-z0-9-]*:)/).map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf(':'); return { type: x.slice(0, i).trim(), text: x.slice(i + 1).trim() }; });
    const text = buildMessage({ type: str(flags.type), scope: str(flags.scope), subject: str(flags.subject), body: str(flags.body), breaking: str(flags.breaking), issue: str(flags.issue), changes }, { convention: r.convention, settings: r.settings });
    const errors = checkMessage(text, { convention: r.convention, settings: r.settings, scopes });
    process.stdout.write(text);
    if (errors.length) { console.error(errors.map((e) => `- ${e}`).join('\n')); process.exit(1); }
  } else if (cmd === 'scopes') {
    console.log(scopes.length ? scopes.join('\n') : `(${r.settings.scopes === 'none' ? 'no scopes' : 'any scope'})`);
  } else {
    console.error('Usage: commit-convention.mjs detect [--json] | check "<message>" | --file f | message --type t --subject s [...] | scopes');
    process.exit(2);
  }
}
