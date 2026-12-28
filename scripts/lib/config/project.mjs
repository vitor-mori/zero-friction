// The project a file belongs to, its settings after its tag rules, and what the config names across projects.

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
