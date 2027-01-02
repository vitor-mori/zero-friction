#!/usr/bin/env node
// Flags that turn Nx's caches off, typed by hand into commands: NX_NO_CLOUD=true (or --no-cloud) leaves out the
// remote cache that CI already filled, NX_SKIP_NX_CACHE and --skip-nx-cache skip the local and the remote cache, and
// NX_DAEMON=false makes every command build the project graph again. Sessions on one workspace typed NX_NO_CLOUD=true
// 192 times in six days because one line of the repository's own Nx skill suggested it for "a local cache
// experiment", and every one of those runs missed the cache CI had filled.
//
// The PostToolUse hook on Bash (hooks/lint-file.mjs) counts these commands per session; from the third one, in a
// workspace whose nx.json connects Nx Cloud, it adds one line of context once per session (cacheFlagNote), naming the
// instruction files of the repository that tell agents to set the flag. checking-health runs this command for the
// same instruction lines (exit 1 when one tells agents to set a flag).
//
// Usage: cache-flags.mjs [--json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, isMain } from '../lib/args.mjs';
import { tryGit } from '../lib/run.mjs';
import { bumpCounter, readState, writeState } from '../lib/hookio.mjs';

export const FLAGS = [
  { id: 'NX_NO_CLOUD=true', rx: /(?<![\w-])NX_NO_CLOUD=true(?![\w-])/, text: /NX_NO_CLOUD/, cloud: true, effect: 'leaves out the remote cache (Nx Cloud) that CI already filled' },
  { id: '--no-cloud', rx: /(?<![\w-])--no-cloud(?![\w-])/, text: /--no-cloud(?![\w-])/, cloud: true, effect: 'leaves out the remote cache (Nx Cloud) that CI already filled' },
  { id: 'NX_SKIP_NX_CACHE', rx: /(?<![\w-])NX_SKIP_NX_CACHE=(true|1)(?![\w-])/, text: /NX_SKIP_NX_CACHE/, effect: 'skips the local and the remote cache' },
  { id: '--skip-nx-cache', rx: /(?<![\w-])--skip-nx-cache(?![\w-])/, text: /--skip-nx-cache(?![\w-])/, effect: 'skips the local and the remote cache' },
  { id: 'NX_DAEMON=false', rx: /(?<![\w-])NX_DAEMON=false(?![\w-])/, text: /NX_DAEMON=false/, effect: 'turns the Nx daemon off, so every command builds the project graph again' },
];

// The command with every quoted string replaced by Q (a flag inside a quoted argument is text, not a setting), and the
// code handed to a shell (sh -c "…", eval "…") added after it, so it is still read.
function bare(cmd, depth = 0) {
  const inner = [];
  const s = String(cmd || '').replace(/((?<![\w-])(?:sh|bash|zsh|dash|cmd|powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*(?:-c|\/c|-Command)\s+|(?<![\w-])eval\s+)?("((?:[^"\\]|\\.)*)"|'([^']*)')/gi, (all, shell, q, dq, sq) => {
    if (shell && depth < 3) { inner.push(bare(dq ?? sq ?? '', depth + 1)); return `${shell}Q`; }
    return 'Q';
  });
  return inner.length ? `${s} ; ${inner.join(' ; ')}` : s;
}

const ASSIGN = /^[A-Za-z_]\w*=\S*$/;
const WRAPPERS = new Set(['cross-env', 'cross-env-shell', 'env', 'time', 'nice', 'nohup', 'command', 'exec']);
// Package manager commands that are not scripts (installing, listing, publishing): no Nx run.
const PM_BUILTIN = new Set(['install', 'i', 'ci', 'add', 'remove', 'rm', 'uninstall', 'un', 'update', 'up', 'upgrade', 'list', 'ls', 'outdated', 'why', 'info', 'view', 'show', 'publish', 'pack', 'init', 'create', 'login', 'logout', 'config', 'cache', 'store', 'link', 'unlink', 'prune', 'dedupe', 'audit', 'version', 'help', 'whoami', 'search', 'set', 'get']);

// Whether one segment's words (after its env assignments) run Nx: nx itself, through rtk, npx, bunx, pnpx, `pnpm
// exec`, `npm exec`, `yarn dlx`, or a package manager running a script (pnpm verify, npm run test, yarn nx).
function runsNx(words) {
  let i = 0;
  while (i < words.length && (ASSIGN.test(words[i]) || WRAPPERS.has(words[i]) || /^-/.test(words[i]))) i++;
  if (words[i] === 'rtk') i++;
  const w = (words[i] || '').replace(/\.(cmd|exe)$/i, '');
  const nextWord = () => { for (i++; i < words.length; i++) if (!words[i].startsWith('-')) return words[i]; return ''; };
  if (w === 'nx') return true;
  if (['npx', 'bunx', 'pnpx'].includes(w)) return nextWord() === 'nx';
  if (!['pnpm', 'npm', 'yarn', 'bun'].includes(w)) return false;
  let sub = nextWord();
  if (['exec', 'dlx', 'x'].includes(sub)) return nextWord() === 'nx';
  if (sub === 'run' || sub === 'run-script') return !!nextWord();
  if (w === 'npm') return ['test', 't', 'start', 'stop', 'restart'].includes(sub);
  return !!sub && !PM_BUILTIN.has(sub);
}

// The flags a shell command sets: only in a segment (split on && || ; |) that runs Nx, from its env assignments
// (`export` ones in an earlier segment too) and its own words, never inside quoted text
// (`grep "NX_NO_CLOUD=true" SKILL.md` sets nothing).
export function flagsIn(command) {
  const segments = bare(command).split(/&&|\|\||;|\||&|\n/).map((seg) => seg.trim().split(/\s+/).filter(Boolean));
  const exported = [];
  const found = new Set();
  for (const words of segments) {
    if (words[0] === 'export') { exported.push(...words.slice(1).filter((x) => ASSIGN.test(x))); continue; }
    if (!runsNx(words)) continue;
    for (const word of [...exported, ...words]) for (const f of FLAGS) if (f.rx.test(word)) found.add(f.id);
  }
  return FLAGS.filter((f) => found.has(f.id)).map((f) => f.id);
}

// Whether nx.json connects the workspace to Nx Cloud (nxCloudId, or the older nxCloudAccessToken).
export function nxCloudConnected(root) {
  try { const nx = JSON.parse(fs.readFileSync(path.join(root, 'nx.json'), 'utf8')); return !!(nx.nxCloudId || nx.nxCloudAccessToken); } catch { return false; }
}

// The nearest folder at or above `dir` that holds nx.json (no git call), or null.
export function nxRoot(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'nx.json'))) return d;
    if (path.dirname(d) === d) return null;
  }
}

// The repository's instructions for agents: skills and rules under .claude/ and .agents/, AGENTS.md and CLAUDE.md.
function instructionFiles(root) {
  const out = [];
  for (const f of ['AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md', 'GEMINI.md']) if (fs.existsSync(path.join(root, f))) out.push(f);
  const walk = (dir) => {
    if (out.length > 400) return;
    let list = [];
    try { list = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (!['node_modules', '.git'].includes(e.name)) walk(rel); } else if (/\.(md|mdc)$/i.test(e.name)) out.push(rel);
    }
  };
  for (const d of ['.claude/skills', '.claude/rules', '.claude/agents', '.agents']) walk(d);
  return out;
}

// A line that names a flag only to say not to use it, or to say what it is for ("Do not set NX_NO_CLOUD", "nunca use
// --skip-nx-cache", "are for a measured cold run", "belongs to the pipeline", "only for a cold run"), or that tells
// what CI does ("CI runs with NX_NO_CLOUD=true"): no instruction to agents.
const AGAINST = /\b(do not|don't|never|no|avoid|instead of|are for|is for|belongs? to|only|n[aã]o|nunca|evite|sem|s[oó]|apenas)\b|\b(CI|pipelines?)\s+(runs?|uses?|sets?)\b/i;

const STACKS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../stacks');
const MARKER = '.zero-friction-pack.json';
let packDirs;
// The plugin's stack packs by skill name: { 'working-in-nx': '<plugin>/stacks/working-in-nx' }.
function packs() {
  if (packDirs) return packDirs;
  packDirs = {};
  try {
    for (const e of fs.readdirSync(STACKS, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      try { packDirs[JSON.parse(fs.readFileSync(path.join(STACKS, e.name, 'stack.json'), 'utf8')).skill] = path.join(STACKS, e.name); } catch {}
    }
  } catch {}
  return packDirs;
}

// The lines the plugin wrote into an installed stack skill's file (`<skills>/<skill>/<rel>`): the same file of the
// pack it came from (the marker's pack, or a folder named like a pack), without SKILL.md's "## This project" body,
// which is the project's own. An empty set for any other file.
function packLines(root, file) {
  const parts = file.split('/');
  const at = parts.lastIndexOf('skills', parts.length - 3);
  if (at < 0) return new Set();
  const skillDir = path.join(root, ...parts.slice(0, at + 2));
  let pack = parts[at + 1];
  try { pack = JSON.parse(fs.readFileSync(path.join(skillDir, MARKER), 'utf8')).pack || pack; } catch {}
  const dir = packs()[pack];
  if (!dir) return new Set();
  let text = '';
  try { text = fs.readFileSync(path.join(dir, ...parts.slice(at + 2)), 'utf8'); } catch { return new Set(); }
  const lines = text.split(/\r?\n/);
  const out = new Set();
  let own = false;
  for (const l of lines) {
    if (/^## /.test(l)) own = /^## This project\s*$/.test(l);
    if (!own && l.trim()) out.add(l.trim());
  }
  return out;
}

// The commands a line gives: its code spans, or the whole line inside a fenced block. Prose is no command.
function commandsOf(text, fenced) {
  if (fenced) return [text.trim()];
  return [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim());
}

// Whether a command sets flag f: it runs Nx with it (`NX_NO_CLOUD=true nx test`, `nx build --skip-nx-cache`), or it
// is the setting itself (`NX_NO_CLOUD=true`, `--skip-nx-cache`) for the agent to add.
function sets(cmd, f) {
  if (flagsIn(cmd).includes(f.id)) return true;
  const first = cmd.replace(/^export\s+/, '').split(/\s+/)[0];
  return f.rx.test(first) && first.replace(f.rx, '') === '';
}

// Lines of the repository's instructions that tell agents to set one of the flags: [{ file, line, flag, text }].
// Only a command counts (a code span or a line in a fenced block that sets the flag), not prose that names it; the
// plugin's own text in an installed stack skill is left out, since the plugin wrote it. NX_NO_CLOUD and --no-cloud
// count only when nx.json connects Nx Cloud.
export function flagSources(root, ids = FLAGS.map((f) => f.id)) {
  const cloud = nxCloudConnected(root);
  const wanted = FLAGS.filter((f) => ids.includes(f.id) && (!f.cloud || cloud));
  if (!wanted.length || !fs.existsSync(path.join(root, 'nx.json'))) return [];
  const hits = [];
  for (const file of instructionFiles(root)) {
    let lines = [];
    try { lines = fs.readFileSync(path.join(root, file), 'utf8').split(/\r?\n/); } catch { continue; }
    const plugin = packLines(root, file);
    let fenced = false;
    lines.forEach((text, i) => {
      if (/^\s*(```|~~~)/.test(text)) { fenced = !fenced; return; }
      if (AGAINST.test(text) || plugin.has(text.trim())) return;
      const cmds = commandsOf(text, fenced);
      for (const f of wanted) if (cmds.some((c) => sets(c, f))) hits.push({ file, line: i + 1, flag: f.id, text: text.trim().slice(0, 160) });
    });
  }
  return hits;
}

const sessionKey = (input) => input.session_id || 'nosession';

// The PostToolUse note: from the third command of the session that sets a flag, in a workspace connected to Nx Cloud,
// one line of context, once per session. Null otherwise.
export function cacheFlagNote(input, { threshold = 3 } = {}) {
  if (input.tool_name !== 'Bash' || !input.tool_input?.command) return null;
  const found = flagsIn(input.tool_input.command);
  if (!found.length) return null;
  const n = bumpCounter('cache-flags', sessionKey(input));
  const seen = readState('cache-flags-seen', sessionKey(input), []);
  writeState('cache-flags-seen', sessionKey(input), [...new Set([...(Array.isArray(seen) ? seen : []), ...found])]);
  if (n < threshold || readState('cache-flags-note', sessionKey(input))) return null;
  // The workspace and whether it is connected, read once per session and folder: a session without Nx Cloud would
  // otherwise read nx.json again at every later command.
  const cwd = path.resolve(input.cwd || process.cwd());
  const cacheKey = `${sessionKey(input)}-${cwd}`;
  let ws = readState('cache-flags-cloud', cacheKey);
  if (!ws) {
    const root = nxRoot(cwd);
    ws = { root, cloud: !!root && nxCloudConnected(root) };
    writeState('cache-flags-cloud', cacheKey, ws);
  }
  if (!ws.root || !ws.cloud) return null;
  const root = ws.root;
  writeState('cache-flags-note', sessionKey(input), { at: new Date().toISOString() });
  const ids = [...new Set([...(Array.isArray(seen) ? seen : []), ...found])];
  const effects = FLAGS.filter((f) => ids.includes(f.id)).map((f) => `${f.id} ${f.effect}`);
  const sources = flagSources(root, ids);
  const from = sources.length
    ? ` It comes from the repository's own instructions: ${sources.slice(0, 3).map((s) => `${s.file}:${s.line}`).join(', ')}; say in the report that this line sends sessions past the cache, and offer the change.`
    : '';
  return `zero-friction: ${n} commands in this session turned Nx's cache off by hand (${effects.join('; ')}). nx.json connects Nx Cloud here, so CI's results for this branch's base are there to reuse. Drop the flag unless there is a reason for it (no Nx Cloud token on this machine, offline, a cold run you are measuring), and say the reason in the report when you keep it.${from}`;
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const root = tryGit(['rev-parse', '--show-toplevel'], process.cwd()) || process.cwd();
  const hits = flagSources(root);
  if (flags.json) console.log(JSON.stringify({ cloud: nxCloudConnected(root), hits }, null, 2));
  else if (!hits.length) console.log('No instruction of the repository tells agents to turn the Nx cache off.');
  else console.log(hits.map((h) => `${h.file}:${h.line}: ${h.flag} — ${h.text}`).join('\n'));
  process.exit(hits.length ? 1 : 0);
}
