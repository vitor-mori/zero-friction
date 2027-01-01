// codegraph, the code graph and its MCP server, wired for this project only, without its prompt hook or telemetry
// unless the config asks for them.
import fs from 'node:fs';
import path from 'node:path';
import { readJsonOr as readJson } from '../../lib/files.mjs';
import { excludeLocally } from '../../lib/run.mjs';
import { programOf, osSpecific, hookCommands } from '../hook-portability.mjs';
import { which, runOut } from './bins.mjs';

// codegraph's prompt hook in any spelling: `codegraph prompt-hook`, `codegraph.cmd prompt-hook` (what codegraph writes
// on Windows), `.exe`, a quoted or absolute path to it, or `npx @colbymchenry/codegraph prompt-hook`.
export const isPromptHook = (command) => /(^|[\s"'\\/])codegraph(\.(cmd|exe|bat|ps1))?["']?\s+prompt-hook\b/i.test(String(command || ''));
// A hook whose program is codegraph itself, by any name or path.
export const isCodegraphHook = (command) => { const p = programOf(command); return !!p && /^codegraph(\.(cmd|exe|bat|ps1))?$/i.test(String(p.text).split(/[\\/]/).pop()); };
const settingsPath = (root, local = false) => path.join(root, '.claude', local ? 'settings.local.json' : 'settings.json');

// The codegraph hooks of the committed settings.json: [{ event, command, prompt, osSpecific }]. `osSpecific` names why
// the spelling runs on one system only (codegraph.cmd on Windows, /home/<me>/.local/bin/codegraph), or is null.
export function codegraphHooks(settings) {
  return hookCommands(settings).filter((h) => h.event !== 'statusLine' && (isCodegraphHook(h.command) || isPromptHook(h.command)))
    .map((h) => ({ event: h.event, command: h.command, prompt: isPromptHook(h.command), osSpecific: isCodegraphHook(h.command) ? osSpecific(programOf(h.command).text) : null }));
}

// The published npm package first: a versioned release from the registry, which npm checks. codegraph's own install
// scripts fetch whatever sits on its main branch and run it (`| sh`, `| iex` with the execution policy bypassed), so
// they are the fallback only where npm is missing, and the briefing prints the exact command before the yes.
export function codegraphInstall({ platform, hasNpm, hasCurl }) {
  if (hasNpm) return 'npm install -g @colbymchenry/codegraph';
  if (platform === 'win32') return 'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/colbymchenry/codegraph/main/install.ps1 | iex"';
  return hasCurl ? 'curl -fsSL https://raw.githubusercontent.com/colbymchenry/codegraph/main/install.sh | sh' : null;
}

export function checkCodegraph(root, { env, dirs, projectSettings }) {
  const cgBin = which('codegraph', env, dirs);
  const mcp = readJson(path.join(root, '.mcp.json'))?.mcpServers || {};
  const hooks = codegraphHooks(projectSettings);
  const local = readJson(settingsPath(root, true)) || {};
  const promptHook = hooks.some((h) => h.prompt) || codegraphHooks(local).some((h) => h.prompt);
  return { ignored: indexIgnored(root), bin: cgBin, version: cgBin ? runOut(cgBin, ['--version'], { env }).out.split('\n')[0] : null, mcp: !!mcp.codegraph, index: fs.existsSync(path.join(root, '.codegraph')), promptHook, hooks, telemetry: cgBin ? !/\b(off|disabled)\b/i.test(runOut(cgBin, ['telemetry'], { env }).out) : null };
}

// Whether .gitignore already keeps the index out (.codegraph, .codegraph/, /.codegraph/ or a broader line naming it).
export const indexIgnored = (root) => {
  let text = '';
  try { text = fs.readFileSync(path.join(root, '.gitignore'), 'utf8'); } catch { return false; }
  return text.split(/\r?\n/).some((l) => /^\/?\.codegraph\/?(\*\*?)?\s*$/.test(l.trim()));
};
export function ignoreIndex(root) {
  if (indexIgnored(root)) return false;
  const file = path.join(root, '.gitignore');
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch {}
  fs.writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}.codegraph/\n`);
  return true;
}

export function planCodegraph(state, a, cmdOf) {
  const steps = [];
  if (!state.codegraph.bin) { const run = cmdOf('codegraph'); steps.push(run ? { addon: 'codegraph', kind: 'install', run, why: 'not installed' } : { addon: 'codegraph', kind: 'note', why: 'no installer for this machine: install codegraph by hand' }); }
  if (!state.codegraph.mcp) steps.push({ addon: 'codegraph', kind: 'wire', run: 'codegraph install --yes --target=claude --location=local', why: 'MCP server and instructions for this project only' });
  if (!state.codegraph.index) steps.push({ addon: 'codegraph', kind: 'wire', run: 'codegraph init', why: 'build the index (.codegraph/)' });
  if (!state.codegraph.ignored) steps.push({ addon: 'codegraph', kind: 'wire', fn: 'ignoreIndex', why: 'keep the index (.codegraph/) out of git: add it to .gitignore' });
  const wiring = steps.some((x) => x.addon === 'codegraph' && x.kind !== 'note');
  if (!a.codegraph.promptHook && (state.codegraph.promptHook || wiring)) steps.push({ addon: 'codegraph', kind: 'tune', fn: 'removePromptHook', why: 'codegraph adds a hook to every prompt; it stays off until an eval shows a gain' });
  // A kept codegraph hook spelled for one system (codegraph install writes codegraph.cmd on Windows) fails on every
  // other machine that clones the project; codegraph install on Windows writes that spelling again.
  const kept = (state.codegraph.hooks || []).filter((h) => h.osSpecific && (!h.prompt || a.codegraph.promptHook));
  if (kept.length || (wiring && a.codegraph.promptHook)) steps.push({ addon: 'codegraph', kind: 'tune', fn: 'portableCodegraphHooks', keepPrompt: !!a.codegraph.promptHook, why: 'codegraph hooks spelled for one system (codegraph.cmd, a path of this machine) leave the committed .claude/settings.json for .claude/settings.local.json, in this machine\'s spelling' });
  if (!a.codegraph.telemetry && (state.codegraph.telemetry !== false || wiring)) steps.push({ addon: 'codegraph', kind: 'tune', run: 'codegraph telemetry off', why: 'usage statistics off' });
  return steps;
}

// Takes out of a settings object the hooks `drop` picks, dropping groups and events left empty; returns them as
// [{ event, group (without its hooks), hook }].
function takeHooks(s, drop) {
  const taken = [];
  for (const [event, groups] of Object.entries(s?.hooks || {})) {
    if (!Array.isArray(groups)) continue;
    const left = groups.map((g) => {
      const { hooks = [], ...rest } = g || {};
      const keep = hooks.filter((h) => { const out = h && typeof h.command === 'string' && drop(h, event); if (out) taken.push({ event, group: rest, hook: h }); return !out; });
      return { ...g, hooks: keep };
    }).filter((g) => g.hooks.length);
    if (left.length) s.hooks[event] = left; else delete s.hooks[event];
  }
  if (s?.hooks && !Object.keys(s.hooks).length) delete s.hooks;
  return taken;
}
const writeJson = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 2) + '\n'); };

// codegraph install adds its prompt hook to UserPromptSubmit in .claude/settings.json (`codegraph.cmd prompt-hook` on
// Windows); remove only that entry, in any spelling, there and in .claude/settings.local.json.
export function removePromptHook(root) {
  let changed = false;
  for (const file of [settingsPath(root), settingsPath(root, true)]) {
    const s = readJson(file);
    if (!s?.hooks?.UserPromptSubmit) continue;
    if (takeHooks(s, (h, event) => event === 'UserPromptSubmit' && isPromptHook(h.command)).length) { writeJson(file, s); changed = true; }
  }
  return changed;
}

// The codegraph hooks the project keeps, when the committed settings.json names codegraph in a way only one system
// runs. A bare `codegraph` is not the portable answer: codegraph's Windows installer puts only codegraph.cmd on PATH,
// and Git Bash, which runs hooks on Windows, applies no PATHEXT (codegraph issue #1466), so a bare name fails there as
// codegraph.cmd fails on Linux. Each such hook moves to .claude/settings.local.json (per machine, kept out of git) in
// this machine's spelling, codegraph's own: codegraph.cmd on Windows, codegraph elsewhere. The prompt hook moves only
// when `keepPrompt` (addons.codegraph.promptHook); otherwise removePromptHook takes it. Returns the hooks moved.
export function portableCodegraphHooks(root, { platform = process.platform, keepPrompt = false } = {}) {
  const file = settingsPath(root);
  const s = readJson(file);
  if (!s?.hooks) return [];
  const taken = takeHooks(s, (h) => isCodegraphHook(h.command) && !!osSpecific(programOf(h.command).text) && (keepPrompt || !isPromptHook(h.command)));
  if (!taken.length) return [];
  const own = platform === 'win32' ? 'codegraph.cmd' : 'codegraph';
  const localFile = settingsPath(root, true);
  const local = readJson(localFile) || {};
  local.hooks = local.hooks || {};
  for (const t of taken) {
    const p = programOf(t.hook.command);
    const command = `${t.hook.command.slice(0, p.start)}${own}${t.hook.command.slice(p.end)}`;
    const groups = (local.hooks[t.event] = local.hooks[t.event] || []);
    if (groups.some((g) => (g.hooks || []).some((h) => h.command === command))) continue;
    let g = groups.find((x) => (x.matcher || '') === (t.group.matcher || ''));
    if (!g) groups.push((g = { ...t.group, hooks: [] }));
    g.hooks.push({ ...t.hook, command });
  }
  writeJson(file, s);
  writeJson(localFile, local);
  excludeLocally(root, '.claude/settings.local.json');
  return taken.map((t) => t.hook.command);
}
