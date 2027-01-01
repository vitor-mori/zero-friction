// The Atlassian Rovo MCP server: servers on the v1 endpoints moved to v2 in their own scope, and one added when the
// tracker or git host connects through it and none is set up.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJsonOr as readJson } from '../../lib/files.mjs';

export const ATLASSIAN_V2 = 'https://mcp.atlassian.com/v2/mcp';
const ATLASSIAN_V1 = /^https?:\/\/mcp\.atlassian\.com\/v1\/(sse|mcp)(\/authv2)?\/?(\?.*)?$/;
const ATLASSIAN_ANY = /^https?:\/\/mcp\.atlassian\.com\//;

// Atlassian MCP servers in every scope Claude Code reads for this project: project (.mcp.json), local and user
// (~/.claude.json, or $CLAUDE_CONFIG_DIR/.claude.json).
export function atlassianServers(root, { home = os.homedir(), env = process.env } = {}) {
  const userFile = env.CLAUDE_CONFIG_DIR ? path.join(path.resolve(env.CLAUDE_CONFIG_DIR), '.claude.json') : path.join(home, '.claude.json');
  const user = readJson(userFile) || {};
  const scopes = [['project', readJson(path.join(root, '.mcp.json'))?.mcpServers], ['local', user.projects?.[root]?.mcpServers || user.projects?.[root.replace(/\\/g, '/')]?.mcpServers], ['user', user.mcpServers]];
  const out = [];
  for (const [scope, servers] of scopes) for (const [name, cfg] of Object.entries(servers || {})) {
    const url = cfg?.url || '';
    if (!ATLASSIAN_ANY.test(url)) continue;
    out.push({ name, scope, url, legacy: ATLASSIAN_V1.test(url), headers: !!(cfg.headers && Object.keys(cfg.headers).length) });
  }
  return out;
}

// Moves one Atlassian server to v2 in the file of its scope, keeping every other field (its headers among them).
// Returns true when the file changed. Claude Code reads the change at its next start or /mcp reconnect, and a
// session running while the file changes may write its own copy back: the plan says to restart Claude Code.
export function moveAtlassianServer(root, { name, scope }, { home = os.homedir(), env = process.env } = {}) {
  const file = scope === 'project' ? path.join(root, '.mcp.json') : env.CLAUDE_CONFIG_DIR ? path.join(path.resolve(env.CLAUDE_CONFIG_DIR), '.claude.json') : path.join(home, '.claude.json');
  const data = readJson(file);
  if (!data) return false;
  const servers = scope === 'local' ? (data.projects?.[root] || data.projects?.[root.replace(/\\/g, '/')])?.mcpServers : data.mcpServers;
  const cfg = servers?.[name];
  if (!cfg || !ATLASSIAN_V1.test(cfg.url || '')) return false;
  servers[name] = { ...cfg, type: 'http', url: ATLASSIAN_V2 };
  // ~/.claude.json holds every setting and session of Claude Code, which may write it at the same time: the new text
  // goes to a temporary file beside it, with the same permissions (it can hold auth headers), and replaces it in one
  // rename, so a crash never leaves it half written.
  let mode = 0o600;
  try { mode = fs.statSync(file).mode & 0o777; } catch {}
  const tmp = `${file}.${process.pid}.zf-tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode });
  try { fs.chmodSync(tmp, mode); } catch {}
  fs.renameSync(tmp, file);
  return true;
}
const usesAtlassian = (config) => [config.tracker?.connection, config.gitHost?.connection].some((c) => /atlassian|rovo/i.test(String(c || '')))
  && [config.tracker?.kind, config.gitHost?.kind].some((k) => /jira|bitbucket|confluence/i.test(String(k || '')));
const q = (v) => (/^[\w.@-]+$/.test(v) ? v : JSON.stringify(v));

export function planAtlassian(state, config) {
  const steps = [];
  const servers = state.atlassian || [];
  for (const sv of servers.filter((x) => x.legacy)) {
    if (sv.headers) steps.push({ addon: 'mcp', kind: 'wire', fn: 'moveAtlassianServer', server: { name: sv.name, scope: sv.scope }, why: `${sv.name} (${sv.scope} scope) uses the Atlassian MCP v1 endpoint ${sv.url}, switched to v2 by Atlassian on 2027-03-01; move it now: its url becomes ${ATLASSIAN_V2} and its own auth headers stay as they are (no new login). An org admin must allow API-token auth for v2; then restart Claude Code (a running session may write its old copy of ~/.claude.json back) and reconnect in /mcp` });
    else steps.push({ addon: 'mcp', kind: 'wire', run: `claude mcp remove ${q(sv.name)} --scope ${sv.scope} && claude mcp add --transport http --scope ${sv.scope} ${q(sv.name)} ${ATLASSIAN_V2}`, why: `${sv.name} (${sv.scope} scope) uses the Atlassian MCP v1 endpoint ${sv.url}, switched to v2 by Atlassian on 2027-03-01; move it now, then log in again (/mcp or \`claude mcp login ${sv.name}\`), since v2 is a new OAuth resource` });
  }
  if (!servers.length && usesAtlassian(config)) steps.push({ addon: 'mcp', kind: 'wire', run: `claude mcp add --transport http --scope user atlassian ${ATLASSIAN_V2}`, why: 'the tracker or git host connects through the Atlassian MCP and no server is set up; then log in (/mcp or `claude mcp login atlassian`)' });
  return steps;
}
