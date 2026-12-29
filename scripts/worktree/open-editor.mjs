#!/usr/bin/env node
// Opens a checkout (by default the worktree the session works in) in the person's editor, so they can read a branch's
// changes there. Only when the person asks: it opens a window on their screen.
//
//   open-editor.mjs [<path>] [--dry-run] [--json]
//
// The command: editor.command from the config (usually the person's user file, since it describes the machine), with
// {path} where the folder goes ("cursor {path}", "idea {path}"); a command without {path} gets the folder at the end.
// Empty: VS Code's `code`. Inside WSL the folder is the distro's own (/home/...): run from WSL, VS Code's `code`
// (on PATH through Windows' interop) opens a Remote - WSL window on Windows, and `--remote wsl+<distro> <path>` is
// added only when the command is Windows' own program (code.exe, a /mnt/<drive>/ path), which would otherwise read
// the path as a Windows one. A Windows path under /mnt/<drive>/ is opened as it is.
// It starts the editor detached and returns at once, saying what it ran. Exit 0 started (or a dry run); 1 the editor
// could not start (not found: says how to set editor.command); 2 usage or no such folder.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { checkoutRoot } from '../lib/worktree-paths.mjs';
import { isWsl, wslDistro, windowsDrive } from '../lib/platform.mjs';
import { commandFor } from '../lib/run.mjs';

// Splits a command line into words: double or single quotes keep spaces, nothing else is interpreted (no shell runs).
export function splitCommand(text) {
  const words = []; let cur = ''; let quote = ''; let has = false;
  for (const ch of String(text || '')) {
    if (quote) { if (ch === quote) quote = ''; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; has = true; continue; }
    if (/\s/.test(ch)) { if (has || cur) words.push(cur); cur = ''; has = false; continue; }
    cur += ch; has = true;
  }
  if (quote) throw new Error(`unclosed ${quote} in editor.command`);
  if (has || cur) words.push(cur);
  return words;
}

// True when the program is Windows' own (a name ending in .exe or .cmd, such as Code.exe or code.cmd): from WSL it
// reads paths as Windows ones, so a distro path goes to it as --remote wsl+<distro>. VS Code's `code` shell script is
// not, even under /mnt/<drive>/ (…/Microsoft VS Code/bin/code, what WSL's PATH holds): it opens the Remote - WSL
// window by itself and takes the distro path as it is.
export const windowsProgram = (bin) => /\.(exe|cmd)$/i.test(String(bin));

// { bin, args, how }: what to run for one folder. `how` says in words why this form was chosen.
export function editorCommand(folder, { command = '', wsl = false, distro = '' } = {}) {
  const words = splitCommand(command);
  const custom = words.length > 0;
  const [bin, ...rest] = custom ? words : ['code'];
  const vscode = /^code(-insiders)?(\.exe|\.cmd)?$/i.test(path.basename(bin));
  const distroPath = wsl && !windowsDrive(folder);
  if (distroPath && vscode && windowsProgram(bin) && distro && !rest.some((a) => a === '--remote' || a.startsWith('--remote='))) {
    return { bin, args: ['--remote', `wsl+${distro}`, ...withPath(rest, folder)], how: `VS Code (Windows program) on distro ${distro} through --remote wsl+${distro}` };
  }
  return { bin, args: withPath(rest, folder), how: custom ? 'editor.command' : wsl ? 'VS Code from WSL (opens a Remote - WSL window)' : 'VS Code (code)' };
}

function withPath(args, folder) {
  return args.some((a) => a.includes('{path}')) ? args.map((a) => a.split('{path}').join(folder)) : [...args, folder];
}

// The words joined for the person to read (and copy): each one with a space or quote in it is quoted.
export const showCommand = ({ bin, args }) => [bin, ...args].map((w) => (/[\s"']/.test(w) ? `"${w.replace(/"/g, '\\"')}"` : w)).join(' ');

// Starts it detached (the editor outlives this script and its session) and resolves once it started or failed. On
// Windows `code` is code.cmd, which only cmd.exe runs: commandFor builds that line with the arguments quoted.
export function startDetached({ bin, args }, { spawnImpl = spawn, env = process.env, platform = process.platform } = {}) {
  return new Promise((resolve) => {
    const c = commandFor(bin, args, { env, platform });
    let child;
    try { child = spawnImpl(c.command, c.args, { ...c.options, detached: true, stdio: 'ignore', windowsHide: true, shell: false }); }
    catch (e) { resolve({ started: false, error: e.message }); return; }
    let done = false;
    const end = (v) => { if (!done) { done = true; resolve(v); } };
    child.once('error', (e) => end({ started: false, error: e.code === 'ENOENT' ? `${bin} not found` : e.message }));
    child.once('spawn', () => { child.unref(); end({ started: true, pid: child.pid }); });
  });
}

export async function openEditor(target, config, { env = process.env, platform = process.platform, dryRun = false, spawnImpl, wsl = isWsl({ env, platform }) } = {}) {
  const folder = path.resolve(target);
  if (!fs.existsSync(folder)) return { started: false, error: `No such folder: ${folder}`, usage: true };
  const cmd = editorCommand(folder, { command: config?.editor?.command || '', wsl, distro: wslDistro(env) });
  const out = { folder, command: showCommand(cmd), how: cmd.how };
  if (dryRun) return { ...out, started: false, dryRun: true };
  const r = await startDetached(cmd, { spawnImpl, env, platform });
  return { ...out, ...r };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'dry-run']);
  let config = {}; let root = process.cwd();
  try { ({ root, config } = loadConfig()); } catch {}
  const target = _[0] || checkoutRoot(root) || root;
  const r = await openEditor(target, config, { dryRun: !!flags['dry-run'] });
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else if (r.usage) console.error(r.error);
  else if (r.dryRun) console.log(`Would run: ${r.command} (${r.how})`);
  else if (r.started) console.log(`Opened ${r.folder} in the editor: ${r.command} (${r.how}).`);
  else console.error(`The editor did not start (${r.error}): ${r.command}. Set the command that opens a folder with config.mjs set editor.command "<editor> {path}" --user.`);
  process.exit(r.usage ? 2 : r.started || r.dryRun ? 0 : 1);
}
