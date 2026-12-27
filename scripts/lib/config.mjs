// Finds the project root and loads .zero-friction/config.json merged over the template defaults.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { mainCheckoutRoot, checkoutRoot, allCheckouts, samePath } from './worktree-paths.mjs';

// Resolved from this file, not from CLAUDE_PLUGIN_ROOT: a Bash call can inherit that variable from another plugin.
export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function gitRoot(cwd) {
  try {
    // git prints C:/x on Windows; resolve it so it compares equal to path.join results.
    return path.resolve(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
  } catch { return null; }
}

export function findProjectRoot(start = process.cwd()) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.zero-friction', 'config.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return gitRoot(start) || path.resolve(start);
}

function isObject(v) { return v && typeof v === 'object' && !Array.isArray(v); }

export function deepMerge(base, over) {
  if (!isObject(base) || !isObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObject(v) && isObject(base[k]) ? deepMerge(base[k], v) : v;
  return out;
}

export function defaultConfig() {
  return JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'scripts', 'config', 'templates', 'config.json'), 'utf8'));
}

// Three layers, lowest first: the plugin's template, the person's user file, the project's file. A later layer wins;
// objects merge key by key, lists and strings replace. Keys that describe the project itself, or the team's rules
// that the hooks and checks enforce (files: unit checks; commits: the message check; reuse: the copy scan), are read
// only from the project file, so one person's file never changes what the team's hooks run or hold.
export const PROJECT_ONLY = ['$schema', 'version', 'projectType', 'projects', 'commands', 'gates', 'fullCheckBeforePush', 'stackSkills', 'tagRules', 'generators', 'paths', 'gitHost', 'tracker', 'designSystem', 'docsKeptAsReference', 'worktree', 'ui', 'mirror', 'files', 'commits', 'reuse'];
// Inside a project-only object, the keys a person's own file may still set: worktree.dir is where this machine
// keeps worktrees (a folder outside the repository, such as C:/Dev/worktrees/{repo}).
export const USER_ALLOWED = { worktree: ['dir'] };
// Inside an object the user file may set, the keys that are still the team's rule: which changed files count as a
// visual change decides when the exit gate asks for evidence.
export const PROJECT_ONLY_SUBKEYS = { evidence: ['visualChangeGlobs'] };
export const LAYERS = ['default', 'user', 'project'];

// True when a dotted key may be written to the user file (config.mjs set --user).
export function userMaySet(key) {
  const [top, sub] = String(key).split('.');
  if (PROJECT_ONLY.includes(top)) return !!sub && (USER_ALLOWED[top] || []).includes(sub);
  return !(sub && (PROJECT_ONLY_SUBKEYS[top] || []).includes(sub));
}

// The keys of a raw user file that are ignored there, as dotted names ('worktree.portBase', 'commits').
export function userIgnoredKeys(raw) {
  const out = [];
  for (const [k, v] of Object.entries(raw || {})) {
    if (PROJECT_ONLY.includes(k)) {
      const allowed = USER_ALLOWED[k] || [];
      if (allowed.length && isObject(v)) out.push(...Object.keys(v).filter((s) => !allowed.includes(s)).map((s) => `${k}.${s}`));
      else out.push(k);
    } else if (PROJECT_ONLY_SUBKEYS[k] && isObject(v)) out.push(...Object.keys(v).filter((s) => PROJECT_ONLY_SUBKEYS[k].includes(s)).map((s) => `${k}.${s}`));
  }
  return out;
}

// The user file: ZF_CONFIG_HOME, else %APPDATA%\zero-friction on Windows, else $XDG_CONFIG_HOME/zero-friction or
// ~/.config/zero-friction. Not ${CLAUDE_PLUGIN_DATA}: Claude Code deletes that folder when the plugin is uninstalled.
export function userConfigDir(env = process.env, platform = process.platform) {
  if (env.ZF_CONFIG_HOME) return path.resolve(env.ZF_CONFIG_HOME);
  if (platform === 'win32' && env.APPDATA) return path.join(env.APPDATA, 'zero-friction');
  const xdg = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(os.homedir(), '.config');
  return path.join(xdg, 'zero-friction');
}
export const userConfigFile = (env, platform) => path.join(userConfigDir(env, platform), 'config.json');
export const projectConfigFile = (root) => path.join(root, '.zero-friction', 'config.json');

function readJson(file, label) {
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { throw new Error(`Invalid JSON in ${label} ${file}: ${e.message}`); }
}

// The user file without the project-only keys, plus the names it had to drop (validate reports them).
export function userLayer(file = userConfigFile()) {
  const raw = readJson(file, 'user config') || {};
  const values = {};
  const dropped = [];
  for (const [k, v] of Object.entries(raw)) {
    if (PROJECT_ONLY.includes(k)) {
      const allowed = (USER_ALLOWED[k] || []).filter((s) => isObject(v) && typeof v[s] === 'string');
      if (!allowed.length) { dropped.push(k); continue; }
      values[k] = Object.fromEntries(allowed.map((s) => [s, v[s]]));
      if (Object.keys(v).length > allowed.length) dropped.push(`${k} (all but ${allowed.join(', ')})`);
    } else if (PROJECT_ONLY_SUBKEYS[k] && isObject(v)) {
      const team = Object.keys(v).filter((s) => PROJECT_ONLY_SUBKEYS[k].includes(s));
      values[k] = Object.fromEntries(Object.entries(v).filter(([s]) => !team.includes(s)));
      dropped.push(...team.map((s) => `${k}.${s}`));
    } else values[k] = v;
  }
  return { file, exists: fs.existsSync(file), raw, values, dropped };
}

// Returns { root, configured, config, layers }. `configured` is false when the project has no config file; the
// user's values still apply then. `layers` holds each layer's file and raw values, for `config.mjs get --origin`.
export function loadConfig(start = process.cwd(), { userFile } = {}) {
  const root = findProjectRoot(start);
  const file = projectConfigFile(root);
  return composeConfig(root, file, readJson(file, 'project config'), userFile);
}

// The project file as a git ref has it (`git show <ref>:.zero-friction/config.json`), over the defaults and the user
// file as usual. For a checkout that was never set up (master) whose worktrees start from a branch that was (DEV-1006).
// Null when the ref has no such file. `fromRef` in the result names the ref.
export function loadConfigFromRef(root, ref, { userFile } = {}) {
  let text;
  try { text = execFileSync('git', ['show', `${ref}:.zero-friction/config.json`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch { return null; }
  let own;
  try { own = JSON.parse(text); } catch (e) { throw new Error(`Invalid JSON in project config ${ref}:.zero-friction/config.json: ${e.message}`); }
  return { ...composeConfig(root, `${ref}:.zero-friction/config.json`, own, userFile), fromRef: ref };
}

function composeConfig(root, file, own, userFile) {
  const defaults = defaultConfig();
  const user = userLayer(userFile || userConfigFile());
  const layers = [
    { name: 'default', file: path.join(PLUGIN_ROOT, 'scripts', 'config', 'templates', 'config.json'), values: defaults },
    { name: 'user', file: user.file, exists: user.exists, values: user.values, dropped: user.dropped },
    { name: 'project', file, exists: !!own, values: own || {} },
  ];
  const base = deepMerge(defaults, user.values);
  if (!own) {
    // Without a config the commands are unknown: never run the template's example commands.
    base.commands = { formatFile: {}, lintFile: {}, affectedChecks: [], affectedTests: '', fullCheck: '' };
    return { root, configured: false, config: normalizeConfig(base), layers };
  }
  // An empty worktree.dir (the template's, copied at setup) means "the default", so it keeps the person's own folder
  // instead of hiding it; a project that wants Claude Code's folder for everyone writes .claude/worktrees.
  const ownMerged = own.worktree?.dir === '' ? { ...own, worktree: Object.fromEntries(Object.entries(own.worktree).filter(([k]) => k !== 'dir')) } : own;
  const config = deepMerge(base, ownMerged);
  // Command maps are replaced, not merged, so a project can drop a template command.
  if (own.commands) for (const k of Object.keys(own.commands)) config.commands[k] = own.commands[k];
  // The template's example projects and sources never apply to a project that set its own config.
  if (!own.projects) delete config.projects;
  if (!own.designSystem?.sources) delete config.designSystem.sources;
  return { root, configured: true, config: normalizeConfig(config), layers };
}

export function hasKey(obj, key) {
  let v = obj;
  for (const part of key.split('.')) {
    if (v === null || typeof v !== 'object' || !Object.prototype.hasOwnProperty.call(v, part)) return false;
    v = v[part];
  }
  return true;
}

// The layer that gave a key its value: the highest layer whose file sets it. For an object, `alsoFrom` names the
// lower layers that fill the keys the top one leaves out.
export function originOf(layers, key) {
  const setting = layers.filter((l) => hasKey(l.values, key)).reverse();
  if (!setting.length) return null;
  return { layer: setting[0].name, file: setting[0].file, alsoFrom: setting.slice(1).map((l) => l.name) };
}

// fullCheck is a list of named commands; older configs have one string.
export function checkList(v) {
  if (!v) return [];
  if (typeof v === 'string') return [{ name: 'full', run: v }];
  if (!Array.isArray(v)) return [];
  return v.filter(Boolean).map((x, i) => (typeof x === 'string' ? { name: `check-${i + 1}`, run: x } : { name: x.name || `check-${i + 1}`, run: x.run || x.command || '' })).filter((x) => x.run);
}

const cleanPath = (p) => String(p || '.').replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '') || '.';

// Brings older configs to the current shape: projectType → projects, fullCheck string → list,
// designSystem.source/tokensFile → designSystem.sources. The result keeps every field the project set.
export function normalizeConfig(input) {
  const config = structuredClone(input);
  config.commands ||= {};
  config.commands.fullCheck = checkList(config.commands.fullCheck);
  if (!Array.isArray(config.projects) || !config.projects.length) {
    config.projects = [{ name: 'root', path: '.', type: config.projectType || 'app' }];
  }
  config.projects = config.projects.map((p, i) => {
    const out = { ...p, name: p.name || (cleanPath(p.path) === '.' ? 'root' : cleanPath(p.path).split('/').pop()) || `project-${i + 1}`, path: cleanPath(p.path), type: p.type || 'app' };
    if (out.commands?.fullCheck !== undefined) out.commands = { ...out.commands, fullCheck: checkList(out.commands.fullCheck) };
    return out;
  });
  const ds = (config.designSystem ||= {});
  if (!Array.isArray(ds.sources)) {
    ds.sources = [];
    if (ds.source && ds.source !== 'none') ds.sources.push({ kind: ds.source, role: 'design-reference', ...(ds.tokensFile ? { file: ds.tokensFile } : {}) });
    else if (ds.tokensFile) ds.sources.push({ kind: 'tokens', role: 'design-reference', file: ds.tokensFile });
  }
  ds.sources = ds.sources.map((s) => ({ role: 'design-reference', ...s }));
  config.orchestration = normalizeOrchestration(config.orchestration);
  if (!Array.isArray(config.generators)) config.generators = [];
  config.generators = config.generators.filter((g) => g && g.name && g.command).map((g) => ({ ...g, creates: [].concat(g.creates || []) }));
  if (!config.tagRules || typeof config.tagRules !== 'object') config.tagRules = {};
  config.paths = { ...(config.paths || {}), deliveries: DELIVERIES };
  return config;
}

// orchestration.mode: auto (the plan decides by independent blocks and budget), workflow (always) or main (never).
// Older configs only have workflowMinBlocks/workflowMinRequests; they become auto with the same block threshold.
export function normalizeOrchestration(o = {}) {
  const out = { mode: 'auto', minIndependentBlocks: 2, maxParallel: 4, tokenBudget: 1500000, ...o };
  if (o.minIndependentBlocks === undefined && Number.isFinite(o.workflowMinBlocks)) out.minIndependentBlocks = o.workflowMinBlocks;
  if (!['auto', 'workflow', 'main'].includes(out.mode)) out.mode = 'auto';
  delete out.workflowMinBlocks; delete out.workflowMinRequests;
  return out;
}

// Tokens file for the token comparison: the first source with a file, else the older tokensFile field.
export function tokensFileOf(config) {
  const src = (config.designSystem?.sources || []).find((s) => s.kind === 'tokens' && s.file) || (config.designSystem?.sources || []).find((s) => s.file);
  return src?.file || config.designSystem?.tokensFile || '';
}

// The project a repo-relative file belongs to: the one with the longest matching path ('.' matches everything).
export function projectFor(config, rel) {
  const f = String(rel).replace(/\\/g, '/').replace(/^\.\/+/, '');
  let best = null;
  for (const p of config.projects || []) {
    const ok = p.path === '.' || f === p.path || f.startsWith(`${p.path}/`);
    if (ok && (!best || (p.path === '.' ? 0 : p.path.length) > (best.path === '.' ? 0 : best.path.length))) best = p;
  }
  return best;
}

// A project's settings after its tag rules: tagRules["type:ui"] applies to every project with that tag;
// the project's own stackSkills, commands, sizing and generators win over the tag's.
export function effectiveProject(config, project) {
  if (!project) return null;
  const rules = (project.tags || []).map((t) => config.tagRules?.[t]).filter(Boolean);
  if (!rules.length) return project;
  const asMap = (v) => (Array.isArray(v) ? { '**': v } : v || {});
  const out = { ...project };
  const skills = {};
  for (const src of [...rules.map((r) => r.stackSkills), project.stackSkills]) {
    for (const [g, names] of Object.entries(asMap(src))) skills[g] = [...new Set([...(skills[g] || []), ...[].concat(names)])];
  }
  if (Object.keys(skills).length) out.stackSkills = skills;
  const commands = Object.assign({}, ...rules.map((r) => r.commands || {}), project.commands || {});
  if (Object.keys(commands).length) out.commands = commands;
  out.sizing = Object.assign({}, ...rules.map((r) => r.sizing || {}), project.sizing || {});
  out.generators = [...rules.flatMap((r) => r.generators || []), ...(project.generators || [])];
  return out;
}

// Every stack skill the project names, sorted: the top-level stackSkills, each project's own after its tag rules
// (effectiveProject), as a list or a glob map. tagRules for a tag no project carries name nothing.
export function allStackSkills(config) {
  const names = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v).flatMap((x) => [].concat(x)) : []);
  const out = new Set(names(config.stackSkills));
  for (const p of config.projects || []) for (const n of names(effectiveProject(config, p)?.stackSkills)) out.add(n);
  return [...out].filter((n) => typeof n === 'string' && n).sort();
}

// Generators that apply to a project: global ones without a project or tag filter, ones naming the project or
// one of its tags, and the ones its tag rules or its own entry list.
export function generatorsFor(config, project) {
  const tags = project?.tags || [];
  const global = (config.generators || []).filter((g) => (!g.project && !g.tags) || (project && g.project === project.name) || [].concat(g.tags || []).some((t) => tags.includes(t)));
  const own = (project?.generators || []).map((g) => ({ ...g, creates: [].concat(g.creates || []), project: project.name }));
  return [...global, ...own];
}

// The generator whose `creates` globs match a repo-relative file, or null. Globs are relative to the repository
// root, or to the project's path when the generator belongs to a project.
export function generatorCreating(config, relFile, matches) {
  const rel = String(relFile).replace(/\\/g, '/').replace(/^\.\/+/, '');
  const project = effectiveProject(config, projectFor(config, rel));
  for (const g of generatorsFor(config, project)) {
    const target = g.project && project && project.path !== '.' && rel.startsWith(`${project.path}/`) ? rel.slice(project.path.length + 1) : rel;
    if (g.creates.some((glob) => matches(glob, target) || matches(glob, rel))) return g;
  }
  return null;
}

// The `targets:` list in a spec's front matter (inline [a, b] or one "- glob" per line).
export function specTargets(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(String(text).replace(/\r\n/g, '\n'));
  if (!m) return [];
  const lines = m[1].split('\n');
  const i = lines.findIndex((l) => /^targets:/.test(l));
  if (i < 0) return [];
  const inline = lines[i].replace(/^targets:\s*/, '').trim();
  const strip = (x) => x.trim().replace(/^["']|["']$/g, '');
  if (inline.startsWith('[')) return inline.replace(/^\[|\]$/g, '').split(',').map(strip).filter(Boolean);
  if (inline) return [strip(inline)];
  const out = [];
  for (const l of lines.slice(i + 1)) { const x = /^\s*-\s+(.+)$/.exec(l); if (!x) break; out.push(strip(x[1])); }
  return out;
}

// Specs whose `targets` match the file, each with its subject glossary when there is one. Paths are repo-relative.
export function specsFor(root, config, relFile, matches) {
  const dir = path.join(root, config.paths?.specs || 'docs/specs');
  if (!root || !fs.existsSync(dir)) return [];
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== '_retired') walk(p); continue; }
      if (e.name !== 'spec.md') continue;
      const targets = specTargets(fs.readFileSync(p, 'utf8'));
      if (!targets.some((g) => matches(g, relFile))) continue;
      const glossary = path.join(d, 'glossary.md');
      out.push({ spec: path.relative(root, p).split(path.sep).join('/'), ...(fs.existsSync(glossary) ? { glossary: path.relative(root, glossary).split(path.sep).join('/') } : {}) });
    }
  };
  walk(dir);
  return out.sort((a, b) => a.spec.localeCompare(b.spec));
}

const relTo = (project, rel) => (project && project.path !== '.' && rel.startsWith(`${project.path}/`) ? rel.slice(project.path.length + 1) : rel);

// Everything that applies to one file: its project, stack skills, commands and sizing, with the project's overrides.
// Globs in the top-level stackSkills and command maps are relative to the repository root; globs inside a project are
// relative to that project's path. Commands always run from the repository root with {file} as a root-relative path.
// Where each named skill lives in the project: .claude/skills, .agents/skills, a mirror's target, or a library's
// own skills/ folder (usage skills). Agents without the Skill tool, such as the reviewer, read these files.
export function skillFiles(root, config, names) {
  const dirs = ['.claude/skills', '.agents/skills', ...((Array.isArray(config.mirror) ? config.mirror : []).flatMap((m) => [m?.to, m?.from]).filter((d) => typeof d === 'string' && /skills/.test(d))), 'skills'];
  const found = {}; const missing = [];
  for (const n of names) {
    const hit = [...new Set(dirs)].map((d) => `${d.replace(/\/+$/, '')}/${n}/SKILL.md`).find((rel) => fs.existsSync(path.join(root, rel)));
    if (hit) found[n] = hit; else missing.push(n);
  }
  return { found, missing };
}

export function configFor(config, relFile, matches, root) {
  const rel = String(relFile).replace(/\\/g, '/').replace(/^\.\/+/, '');
  const project = effectiveProject(config, projectFor(config, rel));
  const inProject = relTo(project, rel);
  const skills = new Set();
  for (const [g, names] of Object.entries(config.stackSkills || {})) if (matches(g, rel)) for (const n of [].concat(names)) skills.add(n);
  const ps = project?.stackSkills;
  if (Array.isArray(ps)) ps.forEach((n) => skills.add(n));
  else if (ps && typeof ps === 'object') for (const [g, names] of Object.entries(ps)) if (matches(g, inProject)) for (const n of [].concat(names)) skills.add(n);
  const own = project?.commands || {};
  const pick = (key) => (own[key] !== undefined ? own[key] : config.commands?.[key]);
  const fileCommands = (key) => {
    const map = own[key] !== undefined ? own[key] : config.commands?.[key];
    const target = own[key] !== undefined ? inProject : rel;
    return Object.entries(map || {}).filter(([g]) => matches(g, target)).map(([, c]) => c);
  };
  return {
    file: rel,
    project: project ? { name: project.name, path: project.path, type: project.type, ...(project.tags?.length ? { tags: project.tags } : {}) } : null,
    stackSkills: [...skills],
    ...(root ? (() => { const f = skillFiles(root, config, [...skills]); return { skillFiles: f.found, ...(f.missing.length ? { missingSkills: f.missing } : {}) }; })() : {}),
    commands: {
      formatFile: fileCommands('formatFile'),
      lintFile: fileCommands('lintFile'),
      affectedChecks: pick('affectedChecks') || [],
      affectedTests: pick('affectedTests') || '',
      fullCheck: checkList(pick('fullCheck')),
    },
    sizing: deepMerge(config.sizing || {}, project?.sizing || {}),
    generators: generatorsFor(config, project).map((g) => ({ name: g.name, command: g.command, creates: g.creates })),
    createdBy: generatorCreating(config, rel, matches)?.name || null,
    specs: root ? specsFor(root, config, rel, matches) : [],
    glossary: config.paths?.glossary || 'docs/GLOSSARY.md',
    decisions: project?.decisions || config.paths?.decisions || 'docs/adr',
    // Steps a decision record or a spec makes mandatory for this file (gates): checks/gates.mjs and push.mjs hold them.
    gates: gatesFor(config, rel, matches).map((g) => ({ name: g.name, step: g.step, decision: g.decision || '' })),
  };
}

// gates: [{ name, paths: [globs], step, decision }]: a step a decision record or a spec requires before a change to
// those paths is committed, such as running a model evaluation before changing text a model reads.
export function gatesFor(config, rel, matches) {
  return (Array.isArray(config.gates) ? config.gates : []).filter((g) => g && g.name && g.step && Array.isArray(g.paths) && g.paths.some((p) => matches(p, rel)));
}

// Plans always live here: the workflow, the agents, the hooks and AGENTS.md name this folder.
export const DELIVERIES = '.zero-friction/deliveries';

// The main checkout of a path inside any of the repository's worktrees, or the path itself (worktree-paths.mjs).
export { mainCheckoutRoot, checkoutRoot };

// The deliveries folder of the checkout the session works in: a linked worktree keeps its own plans, so a plan made
// in an issue's worktree sits on that branch (and goes into git with it when deliveriesInGit is on), and the main
// checkout keeps the plans made there. New plans go here.
export function deliveriesDir(root) {
  return path.join(checkoutRoot(root), DELIVERIES);
}

// The checkout that holds delivery <id>: this one when it has the plan, else the main checkout, else the first linked
// worktree that has it; this one when none does (a new delivery). A block's worktree finds the plan of the checkout
// that started the run, and a plan made in the main checkout before 0.26.0 is still found from a worktree.
export function deliveryHome(root, id) {
  const here = checkoutRoot(root);
  const has = (top) => fs.existsSync(path.join(top, DELIVERIES, id, 'plan.md'));
  if (!id || has(here)) return here;
  for (const top of allCheckouts(here)) if (!samePath(top, here) && has(top)) return top;
  return here;
}

export function deliveryDir(root, id) {
  return path.join(deliveryHome(root, id), DELIVERIES, id);
}

// Evidence lives in the delivery folder (deleted with the plan) unless paths.evidence points elsewhere, in the
// checkout that holds the delivery.
export function evidenceDir(root, config, id) {
  const custom = config.paths?.evidence;
  return custom ? path.join(deliveryHome(root, id), custom, id) : path.join(deliveryDir(root, id), 'evidence');
}

// True when evidence outlives the delivery: paths.evidence is set and is not inside the deliveries folder.
export function evidenceKept(root, config) {
  const custom = config.paths?.evidence;
  if (!custom) return false;
  const rel = path.relative(deliveriesDir(root), path.join(checkoutRoot(root), custom));
  return rel.startsWith('..') || path.isAbsolute(rel);
}
