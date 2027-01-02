// A read-only agent's work in a scratch folder: the reviewer reproduces a finding in a copy (git init, a commit, a
// plugin script run on it) and could not, because every write command was refused wherever it ran. A command goes
// through when each of its commands either only reads, or runs in a scratch folder (the system temp, or a folder
// named tmp, temp or scratch outside every checkout) and names no path outside one. Anything the guard cannot be
// sure of (a variable, a substitution, a cd it cannot follow, a script that names a checkout) keeps it refused.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathKey } from '../../scripts/lib/hookio.mjs';
import { PLUGIN_ROOT } from '../../scripts/lib/config.mjs';
import { segmentFolders, commandWords, realTarget } from './edit-shell.mjs';
import { pluginScripts, unquoted } from './command-parts.mjs';
import { outsideAll, namesFolder } from './scratch.mjs';

// The system's temporary folders, as spelled and with links followed (/tmp on macOS is /private/tmp).
export function tempRoots(env = process.env, platform = process.platform) {
  const dirs = [os.tmpdir(), env.TMPDIR, env.TEMP, env.TMP, platform === 'win32' ? '' : '/tmp'].filter(Boolean);
  const out = new Set();
  for (const d of dirs) { out.add(path.resolve(d)); try { out.add(fs.realpathSync(d)); } catch {} }
  return [...out];
}

const under = (abs, d) => { const a = pathKey(abs); const k = pathKey(d); return a === k || a.startsWith(k.endsWith(path.sep) ? k : k + path.sep); };

// A folder or file where a read-only agent may write: outside every checkout and every exempt folder (the plugin,
// ~/.claude), and in the system temp or under a folder named tmp, temp, scratch or scratchpad.
export function scratchPlace(abs, { checkouts = [], exempt = [], temps = tempRoots() } = {}) {
  if (!abs || !outsideAll(abs, checkouts) || exempt.some((d) => under(abs, d))) return false;
  if (temps.some((d) => under(abs, d))) return true;
  return path.resolve(abs).split(path.sep).some((seg) => /^(\.?tmp|temp|scratch|scratchpad)$/i.test(seg));
}

// Commands that reach past the machine (a push, a publish, a request) or change the user's own setup: never from a
// read-only agent, scratch folder or not.
const OUTWARD = [
  /\bgit\b[^;&|]*\s(push|send-email|request-pull)\b/,
  /(^|[\s;&|(])(gh|glab|curl|wget|scp|rsync|ssh|sftp|ftp|sudo|doas|claude|codex|gemini)(\s|$)/,
  /\b(npm|pnpm|yarn|bun)\s+(publish|unpublish|login|logout|adduser|deprecate|dist-tag|owner|token|config|link)\b/,
  /\bnx\s+release\b/,
  /(^|\s)(--global|--system|-g)(\s|$)/,
];
// The plugin's scripts a read-only agent may run on a copy in a scratch folder: they act on the project of the folder
// they run in. Scripts that push, reach a tracker or a host, start servers, change the user's setup or make
// worktrees elsewhere (their folder may be set outside the temp) stay refused.
const SCRATCH_SCRIPTS = {
  checks: true, commits: true, docs: true, reuse: true,
  delivery: ['init-delivery', 'close-plan', 'ready', 'records', 'status', 'published', 'backlog', 'merge-block-states', 'strip-deliveries'],
  config: ['config'],
};
const scratchScript = ({ folder, name, rest }) => {
  const ok = SCRATCH_SCRIPTS[folder];
  return (ok === true || (Array.isArray(ok) && ok.includes(name))) && !/(^|\s)--user\b/.test(rest);
};

// Heredoc bodies taken out of the command (their text is checked on its own). Null when a body the shell expands
// (unquoted delimiter) holds a variable or a substitution.
function withoutHeredocs(cmd) {
  const bodies = [];
  let bad = false;
  const text = cmd.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n([\s\S]*?)\n\s*\2(?=\n|$)/g, (_, q, tag, rest, body) => {
    if (!q && /[$`]/.test(body)) bad = true;
    bodies.push(body);
    return `<<HEREDOC ${rest}`;
  });
  return bad ? null : { text, bodies };
}

// A redirection word: { target } for a file, { fd } for a duplication (2>&1), null for no redirection.
const REDIRECT = /^(?:\d*|&)(>>?|<<?|>&|<&|&>>?)(.*)$/;

// The path-like values of a word: the word, a flag's value after =, a short flag's attached value (-o/tmp/x).
function pathValues(w) {
  const out = [];
  if (w.startsWith('-')) {
    if (w.includes('=')) out.push(w.slice(w.indexOf('=') + 1));
    else if (/^-[A-Za-z]+[/~]/.test(w)) out.push(w.replace(/^-[A-Za-z]+/, ''));
    return out;
  }
  if (/^\w+=/.test(w)) return [w.slice(w.indexOf('=') + 1)];
  return [w];
}
const pathish = (v) => v.includes('/') || v.includes('\\') || v === '.' || v === '..' || v.startsWith('~');
const SYSTEM_BIN = /^\/(usr\/(local\/)?)?s?bin\//;
const INTERPRETERS = /^(node|python3?|bash|sh|zsh|dash|perl|ruby|deno|bun|tsx|ts-node)$/;

// Whether a script file a command runs (outside the plugin) names a checkout: read only its first 200 kB.
function scriptNames(file, dirs) {
  try { const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(200000); const n = fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd); return namesFolder(buf.subarray(0, n).toString('utf8'), dirs); } catch { return false; }
}

// Whether `cmd`, refused as a write for a read-only agent, only writes in scratch folders. `isRead(segment, dir)`
// says whether one command alone only reads (readOnlyWrite without this rule). `checkouts` are the checkouts to keep;
// `exempt` the plugin and the agents' own folders.
export function scratchWork(cmd, cwd, { checkouts = [], exempt = [], isRead = () => false, temps = tempRoots() } = {}) {
  const roots = [PLUGIN_ROOT, process.env.CLAUDE_PLUGIN_ROOT].filter(Boolean);
  const c0 = String(cmd || '').replace(/\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT\b/g, process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT);
  const h = withoutHeredocs(c0);
  if (!h || !checkouts.length) return false;
  const keep = [...new Set([...checkouts, ...checkouts.map((d) => { try { return fs.realpathSync(d); } catch { return d; } })])];
  if (h.bodies.some((b) => namesFolder(b, [...keep, ...exempt]))) return false;
  const u = unquoted(h.text);
  if (OUTWARD.some((rx) => rx.test(u))) return false;
  if (!pluginScripts(h.text, cwd).every(scratchScript)) return false;
  const place = (abs) => scratchPlace(abs, { checkouts: keep, exempt, temps });
  const inTemp = (abs) => place(abs) && temps.some((d) => under(abs, d));
  const pluginScript = (abs) => roots.some((r) => under(abs, path.join(r, 'scripts'))) && /\.mjs$/.test(abs);
  for (const { text, dir, cd } of segmentFolders(h.text, cwd)) {
    if (cd || !text.trim()) continue;
    const words = commandWords(text);
    if (words.some((x) => x.unknown)) return false;
    // Redirections: each target a scratch file or /dev/null, wherever the command runs.
    const redirects = [];
    const bare = [];
    for (let i = 0; i < words.length; i++) {
      const x = words[i];
      const r = !x.quoted && x.w !== '<<HEREDOC' && x.w.match(REDIRECT);
      if (r) {
        let target = r[2];
        if (!target && words[i + 1]) { i++; target = words[i].w; }
        if (r[1].startsWith('<') || /^&?\d+$|^-$/.test(target)) continue;
        redirects.push(target);
        continue;
      }
      bare.push(x);
    }
    if (!redirects.every((t) => t === '/dev/null' || ((dir !== null || path.isAbsolute(t)) && place(realTarget(dir ?? '/', t))))) return false;
    const k = bare.findIndex((x) => x.quoted || !/^\w+=/.test(x.w));
    const program = k >= 0 ? bare[k].w : '';
    const interp = INTERPRETERS.test(path.basename(program));
    const fed = bare.some((x) => !x.quoted && x.w === '<<HEREDOC');
    // A command alone that only reads runs anywhere (code fed to an interpreter through a heredoc never counts).
    const bareText = redirects.length ? bare.map((x) => (x.quoted ? `"${x.w.replace(/["\\$`]/g, '\\$&')}"` : x.w)).join(' ') : text;
    if (!(interp && fed) && isRead(bareText, dir ?? cwd)) continue;
    // A command that writes: in a scratch folder (git only in the system temp, where no other repository can hold
    // it), with every path it names in one; what cp or git clone copies from only reads.
    if (dir === null || !place(realTarget(dir, '.'))) return false;
    if (k < 0) continue;
    if (path.basename(program) === 'git' && !inTemp(realTarget(dir, '.'))) return false;
    const args = bare.slice(k + 1);
    const sources = new Set();
    if (program === 'cp' && !args.some((x) => /^(-t|--target-directory)/.test(x.w))) {
      args.filter((x) => x.quoted || !x.w.startsWith('-')).slice(0, -1).forEach((x) => sources.add(x));
    }
    if (program === 'git') {
      const at = args.findIndex((x) => x.w === 'clone');
      const src = at >= 0 && args.slice(at + 1).find((x) => x.quoted || !x.w.startsWith('-'));
      if (src) sources.add(src);
    }
    if (program.includes('/') || program.includes('\\')) {
      const abs = realTarget(dir, program);
      if (!SYSTEM_BIN.test(abs) && !pluginScript(abs) && (!place(abs) || scriptNames(abs, keep))) return false;
    }
    // The script an interpreter runs: the plugin's own, or a scratch one that names no checkout.
    let script = null;
    if (interp) {
      for (const x of args) {
        if (!x.quoted && x.w.startsWith('-')) {
          // A shell's -c runs a command line the guard would have to read again: not followed.
          if (/^(bash|sh|zsh|dash)$/.test(path.basename(program)) && /^-\w*c/.test(x.w)) return false;
          if (/^(-e|-c|-E|-p|-pe|--eval|--print)$/.test(x.w)) break;
          continue;
        }
        script = x;
        break;
      }
    }
    if (script && /\.\w+$/.test(script.w)) {
      const abs = realTarget(dir, script.w);
      if (!pluginScript(abs) && (!place(abs) || scriptNames(abs, [...keep, ...exempt]))) return false;
    }
    for (const x of [...bare.slice(0, Math.max(k, 0)), ...args]) {
      if (sources.has(x) || x === script) continue;
      if (!x.quoted && x.w.startsWith('~') && !/^~(\/|$)/.test(x.w)) return false;
      // Code given inline (node -e, python -c) names no checkout either.
      if (interp && x.quoted && (namesFolder(x.w, [...keep, ...exempt]) || /\.\.[\\/]/.test(x.w))) return false;
      for (const v of pathValues(x.w)) {
        if (!pathish(v)) continue;
        const abs = realTarget(dir, v === '~' || v.startsWith('~/') ? path.join(os.homedir(), v.slice(1)) : v);
        if (!pluginScript(abs) && !place(abs)) return false;
      }
    }
  }
  return true;
}
