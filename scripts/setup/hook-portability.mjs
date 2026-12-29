#!/usr/bin/env node
// Finds the hooks in a project's committed .claude/settings.json that run on one system only. The file is shared by
// everyone who clones the project, on Windows, macOS, Linux and WSL, while a hook's command runs in Git Bash on Windows
// (PowerShell when Git Bash is missing) and in sh elsewhere. A particles hook called `codegraph.cmd`, which does not
// exist on Linux, and failed on every prompt in WSL. .claude/settings.local.json is per machine and is not read.
// A command is reported when its program (or the script a runner such as node starts) ends in .cmd, .bat, .exe or
// .ps1, is a Windows path (C:\..., \\server, %VAR%), or an absolute path of one machine (/usr, /home, /Users, /opt,
// /root, /mnt, ~, $HOME). ${CLAUDE_PROJECT_DIR} and ${CLAUDE_PLUGIN_ROOT} paths and a relative script are portable.
// --fix rewrites only what stays working on every machine that ran it before:
//   - a bare `name.exe` → `name` (Git Bash, PowerShell and cmd find an .exe by its bare name);
//   - a bare `name.cmd`, `.bat` or `.ps1` → `name` only on Windows when this machine also has an extensionless `name`
//     or `name.exe` on PATH (an npm shim): Git Bash applies no PATHEXT, so a bare name never finds a .cmd alone
//     (codegraph issue #1466, why codegraph writes `codegraph.cmd` on Windows);
//   - an absolute path to a program in a bin folder → its bare name, when that name resolves here the same way.
// Exec-form hooks (`args`) are never rewritten: without a shell, Windows needs the real .exe path.
// Usage: hook-portability.mjs [--root <dir>] [--fix] [--json]
// Exit: 0 nothing found (or everything fixed), 1 a hook still runs on one system only, 2 settings.json is not JSON.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot } from '../lib/config.mjs';

export const ADVICE = 'Use the bare program name when every machine has it on PATH under that name (on Windows a bare name finds an .exe or an npm shim, never a .cmd alone), a node script under ${CLAUDE_PROJECT_DIR}, a pinned `shell` when the hook belongs to one system, or move the hook to .claude/settings.local.json (per machine).';

// Programs that start a script: their first argument that is not a flag is checked too (`node C:\x\hook.mjs`).
const RUNNERS = new Set(['node', 'npx', 'bun', 'bunx', 'deno', 'tsx', 'python', 'python3', 'sh', 'bash', 'pwsh', 'powershell']);
const PORTABLE_VARS = /\$\{?CLAUDE_(PROJECT_DIR|PLUGIN_ROOT)\}?/;

// The words of a command from `from` up to the next shell operator, each with where it starts and ends (quotes kept
// in the span); `next` is where that operator is (the command's length when there is none).
export function words(command, from = 0) {
  const out = [];
  const s = String(command || '');
  let i = from;
  for (;;) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length || /[|;<>()]/.test(s[i])) break;
    if (s[i] === '&') {
      // PowerShell's call operator (`& "C:\x\y.exe" args`) before the program; anywhere else `&` ends the command.
      if (!out.length && /\s/.test(s[i + 1] || '')) { i++; continue; }
      break;
    }
    const start = i;
    let text = '';
    let quoted = false;
    while (i < s.length && !/\s/.test(s[i]) && !/[|;&<>()]/.test(s[i])) {
      const q = s[i];
      if (q === '"' || q === "'") {
        quoted = true;
        const close = s.indexOf(q, i + 1);
        const end = close < 0 ? s.length : close;
        text += s.slice(i + 1, end);
        i = Math.min(end + 1, s.length);
      } else { text += q; i++; }
    }
    out.push({ text, start, end: i, quoted });
  }
  out.next = i;
  return out;
}

// The program of a command (after VAR=value assignments and PowerShell's `&`), and its index among the words.
export function programOf(command, from = 0) {
  const ws = words(command, from);
  let k = 0;
  while (k < ws.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[k].text) && !ws[k].quoted) k++;
  return ws[k] ? { ...ws[k], index: k, words: ws } : null;
}

// The program of each command in a line (`cd x && foo.cmd`, `a | b`, `a; b`).
export function programsOf(command) {
  const s = String(command || '');
  const out = [];
  let from = 0;
  while (from < s.length) {
    const p = programOf(s, from);
    if (p) out.push(p);
    let i = words(s, from).next;
    if (i <= from && !/[|;&<>()]/.test(s[i] || '')) break;
    while (i < s.length && /[|;&<>()\s]/.test(s[i])) i++;
    from = i;
  }
  return out;
}

// Why one word (a program or a script path) runs on one system only, or null.
export function osSpecific(word) {
  const w = String(word || '');
  if (!w || PORTABLE_VARS.test(w)) return null;
  if (/%[A-Za-z_][A-Za-z0-9_()]*%/.test(w)) return 'a Windows variable (%VAR%)';
  if (/^[A-Za-z]:[\\/]/.test(w) || /^\\\\/.test(w)) return 'a Windows path';
  const ext = w.match(/\.(cmd|bat|exe|ps1)$/i);
  if (ext) return `a Windows-only .${ext[1].toLowerCase()} program`;
  if (w === '/usr/bin/env') return null;
  if (/^(~|\$HOME|\$\{HOME\})(\/|$)/.test(w) || /^\/(usr|home|Users|opt|root|mnt|snap)\//.test(w)) return 'an absolute path of one machine';
  return null;
}

const baseName = (w) => String(w).split(/[\\/]/).pop();
const isBare = (w) => !/[\\/]/.test(w) && !/^[A-Za-z]:/.test(w) && !/%/.test(w) && !/^~/.test(w) && !/^\$/.test(w);
const inBinFolder = (w) => { const parts = String(w).split(/[\\/]/).filter(Boolean); return parts.length > 1 && /^(\.?bin|shims|links)$/i.test(parts[parts.length - 2]); };

// Whether a bare name resolves on this machine the way the hook's shell resolves it: on Windows Git Bash finds only
// an extensionless file or an .exe; elsewhere any executable file on PATH.
export function bareResolves(name, { env = process.env, platform = process.platform } = {}) {
  const dirs = String(env.PATH || env.Path || '').split(platform === 'win32' ? ';' : path.delimiter).filter(Boolean);
  const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
  const names = platform === 'win32' ? [name, `${name}.exe`] : [name];
  return dirs.some((d) => names.some((n) => isFile(path.join(d, n))));
}

// The portable form of a command, or null when no rewrite is sure to keep it working where it worked before.
export function portableCommand(command, { env = process.env, platform = process.platform, program } = {}) {
  const p = program || programOf(command);
  if (!p || !osSpecific(p.text)) return null;
  const base = baseName(p.text);
  const ext = (base.match(/\.(cmd|bat|exe|ps1)$/i) || [])[1]?.toLowerCase() || '';
  const name = ext ? base.slice(0, -(ext.length + 1)) : base;
  if (!name || !/^[\w.@+-]+$/.test(name)) return null;
  const bare = isBare(p.text);
  if (!bare && !inBinFolder(p.text)) return null;
  const sure = ext === 'exe' && bare
    ? true
    : ext && ext !== 'exe' ? platform === 'win32' && bareResolves(name, { env, platform }) : bareResolves(name, { env, platform });
  if (!sure) return null;
  const s = String(command);
  return `${s.slice(0, p.start)}${name}${s.slice(p.end)}`;
}

// Every hook command and the status line of a settings object: [{ where, event, command, exec, ref }], where `ref`
// is the object holding `command`.
export function hookCommands(settings) {
  const out = [];
  for (const [event, groups] of Object.entries(settings?.hooks || {})) {
    if (!Array.isArray(groups)) continue;
    groups.forEach((g, i) => (Array.isArray(g?.hooks) ? g.hooks : []).forEach((h, j) => {
      if (h && typeof h.command === 'string') out.push({ where: `hooks.${event}[${i}].hooks[${j}]`, event, command: h.command, exec: Array.isArray(h.args), ref: h });
    }));
  }
  if (settings?.statusLine && typeof settings.statusLine.command === 'string') out.push({ where: 'statusLine', event: 'statusLine', command: settings.statusLine.command, exec: false, ref: settings.statusLine });
  return out;
}

// The hooks that run on one system only: [{ where, command, word, reason, fix }] (`fix`: the portable command or null).
export function findings(settings, opts = {}) {
  const out = [];
  for (const h of hookCommands(settings)) {
    // An exec-form hook's command is the program itself, spaces and all; its arguments are in `args`.
    const programs = h.exec ? [{ text: h.command, index: 0, words: [{ text: h.command }, ...h.ref.args.map((a) => ({ text: String(a) }))] }] : programsOf(h.command);
    const found = [];
    for (const p of programs) {
      let word = p.text;
      let reason = osSpecific(word);
      if (!reason && RUNNERS.has(baseName(word).replace(/\.(exe|cmd)$/i, '').toLowerCase())) {
        const script = p.words.slice(p.index + 1).find((w) => !w.text.startsWith('-') && !/^\/(c|k)$/i.test(w.text));
        if (script && osSpecific(script.text)) { word = script.text; reason = osSpecific(script.text); }
      }
      if (reason) found.push({ p, word, reason, own: word === p.text });
    }
    if (!found.length) continue;
    // One rewrite per command, from the last program back so the earlier spans stay where they are.
    let fix = h.exec || found.some((f) => !f.own) ? null : h.command;
    for (const f of [...found].reverse()) {
      if (fix === null) break;
      fix = portableCommand(fix, { ...opts, program: f.p });
    }
    out.push({ where: h.where, event: h.event, command: h.command, word: found.map((f) => f.word).join(', '), reason: `${found.map((f) => f.reason).join('; ')}${h.exec ? ' (exec form: without a shell)' : ''}`, fix, ref: h.ref });
  }
  return out;
}

export function settingsFile(root) { return path.join(root, '.claude', 'settings.json'); }

// Reads the project's settings.json and, with `fix`, writes the safe rewrites. { file, exists, findings, fixed }.
export function checkHooks(root, { fix = false, env = process.env, platform = process.platform } = {}) {
  const file = settingsFile(root);
  if (!fs.existsSync(file)) return { file, exists: false, findings: [], fixed: [] };
  const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  const found = findings(settings, { env, platform });
  const fixed = [];
  if (fix) {
    for (const f of found.filter((x) => x.fix)) { f.ref.command = f.fix; fixed.push({ where: f.where, from: f.command, to: f.fix }); }
    if (fixed.length) fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
  }
  const left = found.filter((f) => !(fix && f.fix)).map(({ ref, ...f }) => f);
  return { file, exists: true, findings: left, fixed };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['fix', 'json']);
  const root = flags.root ? path.resolve(flags.root) : findProjectRoot(process.cwd());
  let r;
  try { r = checkHooks(root, { fix: !!flags.fix }); } catch (e) { console.error(`error: ${settingsFile(root)}: ${e.message}`); process.exit(2); }
  if (flags.json) console.log(JSON.stringify({ ...r, advice: ADVICE }, null, 2));
  else {
    const lines = [];
    if (!r.exists) lines.push(`No ${path.relative(root, r.file)}: no project hooks to check.`);
    for (const f of r.fixed) lines.push(`fixed ${f.where}: ${f.from} → ${f.to}`);
    for (const f of r.findings) lines.push(`${f.where}: \`${f.command}\` runs on one system only: ${f.word} is ${f.reason}.${f.fix ? ` Fix (--fix): \`${f.fix}\`.` : ''}`);
    if (r.findings.length) lines.push(ADVICE);
    if (r.exists && !r.findings.length && !r.fixed.length) lines.push('Every hook in .claude/settings.json runs on any system.');
    console.log(lines.join('\n'));
  }
  process.exit(r.findings.length ? 1 : 0);
}
