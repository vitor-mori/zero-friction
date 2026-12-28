// codegraph, the code graph and its MCP server, wired for this project only, without its prompt hook or telemetry
// unless the config asks for them.
import fs from 'node:fs';
import path from 'node:path';
import { readJsonOr as readJson } from '../../lib/files.mjs';
import { which, runOut } from './bins.mjs';

export function codegraphInstall({ platform, hasNpm, hasCurl }) {
  if (platform === 'win32') return 'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/colbymchenry/codegraph/main/install.ps1 | iex"';
  if (hasCurl) return 'curl -fsSL https://raw.githubusercontent.com/colbymchenry/codegraph/main/install.sh | sh';
  return hasNpm ? 'npm i -g @colbymchenry/codegraph' : null;
}

export function checkCodegraph(root, { env, dirs, projectSettings }) {
  const cgBin = which('codegraph', env, dirs);
  const mcp = readJson(path.join(root, '.mcp.json'))?.mcpServers || {};
  const promptHook = JSON.stringify(projectSettings.hooks?.UserPromptSubmit || []).includes('codegraph prompt-hook');
  return { bin: cgBin, version: cgBin ? runOut(cgBin, ['--version'], { env }).out.split('\n')[0] : null, mcp: !!mcp.codegraph, index: fs.existsSync(path.join(root, '.codegraph')), promptHook, telemetry: cgBin ? !/\b(off|disabled)\b/i.test(runOut(cgBin, ['telemetry'], { env }).out) : null };
}

export function planCodegraph(state, a, cmdOf) {
  const steps = [];
  if (!state.codegraph.bin) { const run = cmdOf('codegraph'); steps.push(run ? { addon: 'codegraph', kind: 'install', run, why: 'not installed' } : { addon: 'codegraph', kind: 'note', why: 'no installer for this machine: install codegraph by hand' }); }
  if (!state.codegraph.mcp) steps.push({ addon: 'codegraph', kind: 'wire', run: 'codegraph install --yes --target=claude --location=local', why: 'MCP server and instructions for this project only' });
  if (!state.codegraph.index) steps.push({ addon: 'codegraph', kind: 'wire', run: 'codegraph init', why: 'build the index (.codegraph/)' });
  const wiring = steps.some((x) => x.addon === 'codegraph' && x.kind !== 'note');
  if (!a.codegraph.promptHook && (state.codegraph.promptHook || wiring)) steps.push({ addon: 'codegraph', kind: 'tune', fn: 'removePromptHook', why: 'codegraph adds a hook to every prompt; it stays off until an eval shows a gain' });
  if (!a.codegraph.telemetry && (state.codegraph.telemetry !== false || wiring)) steps.push({ addon: 'codegraph', kind: 'tune', run: 'codegraph telemetry off', why: 'usage statistics off' });
  return steps;
}

// codegraph install adds `codegraph prompt-hook` to UserPromptSubmit in .claude/settings.json; remove only that entry.
export function removePromptHook(root) {
  const file = path.join(root, '.claude', 'settings.json');
  const s = readJson(file);
  if (!s?.hooks?.UserPromptSubmit) return false;
  const before = JSON.stringify(s.hooks.UserPromptSubmit);
  s.hooks.UserPromptSubmit = s.hooks.UserPromptSubmit.map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !/codegraph prompt-hook/.test(h.command || '')) })).filter((g) => g.hooks.length);
  if (!s.hooks.UserPromptSubmit.length) delete s.hooks.UserPromptSubmit;
  if (!Object.keys(s.hooks).length) delete s.hooks;
  if (JSON.stringify(s.hooks?.UserPromptSubmit || []) === before) return false;
  fs.writeFileSync(file, JSON.stringify(s, null, 2) + '\n');
  return true;
}
