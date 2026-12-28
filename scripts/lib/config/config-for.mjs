// Everything that applies to one file (`config.mjs for <file>`): its project, stack skills and where they live,
// commands, sizing, generators, specs and gates.
import fs from 'node:fs';
import path from 'node:path';
import { deepMerge } from './layers.mjs';
import { checkList } from './normalize.mjs';
import { projectFor, effectiveProject } from './project.mjs';
import { generatorsFor, generatorCreating } from './generators.mjs';
import { specsFor } from './spec-targets.mjs';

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
