// Finds the project root and loads .zero-friction/config.json merged over the template defaults.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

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
  return JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'config.json'), 'utf8'));
}

// Returns { root, configured, config }. `configured` is false when the project has no config file.
export function loadConfig(start = process.cwd()) {
  const root = findProjectRoot(start);
  const file = path.join(root, '.zero-friction', 'config.json');
  const defaults = defaultConfig();
  if (!fs.existsSync(file)) {
    // Without a config the commands are unknown: never run the template's example commands.
    defaults.commands = { formatFile: {}, lintFile: {}, affectedChecks: [], affectedTests: '', fullCheck: '' };
    return { root, configured: false, config: normalizeConfig(defaults) };
  }
  let own;
  try { own = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { throw new Error(`Invalid JSON in ${file}: ${e.message}`); }
  const config = deepMerge(defaults, own);
  // Command maps are replaced, not merged, so a project can drop a template command.
  if (own.commands) for (const k of Object.keys(own.commands)) config.commands[k] = own.commands[k];
  // The template's example projects and sources never apply to a project that set its own config.
  if (!own.projects) delete config.projects;
  if (!own.designSystem?.sources) delete config.designSystem.sources;
  return { root, configured: true, config: normalizeConfig(config) };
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
  return config;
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

const relTo = (project, rel) => (project && project.path !== '.' && rel.startsWith(`${project.path}/`) ? rel.slice(project.path.length + 1) : rel);

// Everything that applies to one file: its project, stack skills, commands and sizing, with the project's overrides.
// Globs in the top-level stackSkills and command maps are relative to the repository root; globs inside a project are
// relative to that project's path. Commands always run from the repository root with {file} as a root-relative path.
export function configFor(config, relFile, matches) {
  const rel = String(relFile).replace(/\\/g, '/').replace(/^\.\/+/, '');
  const project = projectFor(config, rel);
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
    project: project ? { name: project.name, path: project.path, type: project.type } : null,
    stackSkills: [...skills],
    commands: {
      formatFile: fileCommands('formatFile'),
      lintFile: fileCommands('lintFile'),
      affectedChecks: pick('affectedChecks') || [],
      affectedTests: pick('affectedTests') || '',
      fullCheck: checkList(pick('fullCheck')),
    },
    sizing: deepMerge(config.sizing || {}, project?.sizing || {}),
  };
}

export function deliveriesDir(root, config) {
  return path.join(root, config.paths?.deliveries || '.zero-friction/deliveries');
}

// Evidence lives in the delivery folder (deleted with the plan) unless paths.evidence points elsewhere.
export function evidenceDir(root, config, id) {
  const custom = config.paths?.evidence;
  return custom ? path.join(root, custom, id) : path.join(deliveriesDir(root, config), id, 'evidence');
}

// True when evidence outlives the delivery: paths.evidence is set and is not inside the deliveries folder.
export function evidenceKept(root, config) {
  const custom = config.paths?.evidence;
  if (!custom) return false;
  const rel = path.relative(deliveriesDir(root, config), path.join(root, custom));
  return rel.startsWith('..') || path.isAbsolute(rel);
}
