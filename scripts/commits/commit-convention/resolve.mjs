// The convention, changelog source and scopes in effect: the config when it says so, otherwise what the repository
// shows.
import { settingsOf } from './settings.mjs';
import { detectTools, detectBuffer, conformity, gitLog, nxTypes } from './detect.mjs';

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
