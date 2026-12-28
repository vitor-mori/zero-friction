// The project's registered generators: which apply to a project, and which one creates a given file.
import { projectFor, effectiveProject } from './project.mjs';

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
