// The official MCP servers the installed stack packs name, added only when missing.
import path from 'node:path';
import { allStackSkills } from '../../lib/config.mjs';
import { readJsonOr as readJson } from '../../lib/files.mjs';
import { loadPacks } from '../detect-stacks.mjs';
import { readWorkspaces } from '../workspace-projects.mjs';

const safeWorkspaces = (root) => { try { return readWorkspaces(root); } catch { return []; } };

// Each pack server the project's stack skills name, and whether it is present. `enabled` is the plugins the user and
// project settings turn on.
export function checkStackMcp(root, config, { home, enabled }) {
  const mcp = readJson(path.join(root, '.mcp.json'))?.mcpServers || {};
  const userMcp = readJson(path.join(home, '.claude.json')) || {};
  const userMcpNames = new Set([...Object.keys(userMcp.mcpServers || {}), ...Object.keys(userMcp.projects?.[root]?.mcpServers || {})]);
  // Packages of the root package.json and of every workspace package or configured project: in a monorepo the
  // package an `npx <tool> add` installed may sit in one app's package.json.
  const pkgDirs = [...new Set(['.', ...(config.projects || []).map((p) => p.path || '.'), ...safeWorkspaces(root).map((w) => w.path)])];
  const deps = {};
  for (const dir of pkgDirs) { const pkg = readJson(path.join(root, dir, 'package.json')) || {}; Object.assign(deps, pkg.dependencies, pkg.devDependencies); }
  // Present: an MCP server of that name in .mcp.json or ~/.claude.json, the package an `npx <tool> add <pkg>` installs,
  // the plugin a `claude plugin install <name>@...` enables, or a plugin in the pack's `providedBy` that bundles the
  // same server (Nx 24.2+'s nx@nx-plugins carries the Nx MCP, so adding nx-mcp too would run it twice).
  const present = (m) => {
    if (mcp[m.name] || userMcpNames.has(m.name)) return true;
    if ((m.providedBy || []).some((id) => enabled[id])) return true;
    const add = /npx \S+ add (\S+)/.exec(m.install || '');
    if (add && deps[add[1]]) return true;
    const plug = /claude plugin install (\S+)/.exec(m.install || '');
    return !!(plug && Object.keys(enabled).some((k) => k === plug[1] && enabled[k]));
  };
  const named = allStackSkills(config);
  const packs = loadPacks().filter((p) => p.mcp?.name && named.includes(p.skill));
  return packs.map((p) => ({ name: p.mcp.name, pack: p.skill, install: p.mcp.install, kind: mcpKind(p.mcp.install), source: pluginSource(p.mcp.install), present: present({ name: p.mcp.name, install: p.mcp.install, providedBy: p.mcp.providedBy }) }));
}

// A pack's entry may install a whole Claude Code plugin (its MCP server plus whatever skills, hooks or agents it
// brings, for everyone who opens the project) rather than one MCP server: the plan and the briefing name it so.
export const mcpKind = (install) => (/claude plugin install /.test(String(install || '')) ? 'plugin' : 'mcp');
const pluginSource = (install) => /claude plugin marketplace add (\S+)/.exec(String(install || ''))?.[1] || null;

export function planStackMcp(state) {
  const steps = [];
  for (const m of state.mcp) if (!m.present && m.install) steps.push({ addon: 'mcp', kind: 'wire', run: m.install.replace(/^claude mcp add (?!--scope)/, 'claude mcp add --scope project '), why: (m.kind || mcpKind(m.install)) === 'plugin'
    ? `${m.name}, named by the ${m.pack} pack: a Claude Code plugin${m.source ? ` from ${m.source}` : ''}, not only an MCP server; with project scope its skills, hooks and MCP server reach everyone who opens the project`
    : `${m.name}, named by the ${m.pack} pack` });
  return steps;
}
