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
// It starts the editor detached and says what it ran. From WSL with VS Code it first finds the distro (WSL_DISTRO_NAME,
// empty in a process systemd started, else `wslpath -w /`) and passes it to `code`, whose script needs it to see WSL;
// it checks that VS Code on Windows has the WSL extension (ms-vscode-remote.remote-wsl), without which the folder
// opens as a network folder (file://wsl.localhost/...) not connected to the distro, and then waits up to --wait
// seconds (30) for a new VS Code server process in the distro before it says the window is connected.
// Exit 0 started (connected, when that applies) or a dry run; 1 the editor could not start (not found: says how to set
// editor.command); 2 usage or no such folder; 4 the WSL extension is missing (nothing started; --anyway opens it as a
// network folder); 5 started, but no WSL connection showed in time.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { checkoutRoot } from '../lib/worktree-paths.mjs';
import { isWsl, wslDistro, windowsDrive, windowsEnv, wslPathOf } from '../lib/platform.mjs';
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
    try { child = spawnImpl(c.command, c.args, { env, ...c.options, detached: true, stdio: 'ignore', windowsHide: true, shell: false }); }
    catch (e) { resolve({ started: false, error: e.message }); return; }
    let done = false;
    const end = (v) => { if (!done) { done = true; resolve(v); } };
    child.once('error', (e) => end({ started: false, error: e.code === 'ENOENT' ? `${bin} not found` : e.message }));
    child.once('spawn', () => { child.unref(); end({ started: true, pid: child.pid }); });
  });
}

// The folder VS Code on Windows keeps its extensions in, seen from WSL (/mnt/c/Users/<you>/.vscode/extensions), or ''.
export function windowsExtensionsDir({ insiders = false, run } = {}) {
  const home = wslPathOf(windowsEnv('USERPROFILE', run ? { run } : {}), run ? { run } : {});
  return home ? path.join(home, insiders ? '.vscode-insiders' : '.vscode', 'extensions') : '';
}

// true / false when the folder could be read, null when it could not (interop off, no profile): then nothing is promised.
export function hasWslExtension(dir, { readdir = (d) => fs.readdirSync(d) } = {}) {
  if (!dir) return null;
  try { return readdir(dir).some((n) => /^ms-vscode-remote\.remote-wsl-\d/i.test(n)); } catch { return null; }
}

// Pids of VS Code server processes in this distro (the WSL side of a Remote - WSL window), read from /proc.
export function serverPids({ proc = '/proc', readdir = (d) => fs.readdirSync(d), read = (f) => fs.readFileSync(f, 'utf8') } = {}) {
  const out = new Set();
  let names = [];
  try { names = readdir(proc); } catch { return out; }
  for (const n of names) {
    if (!/^\d+$/.test(n)) continue;
    try { if (/\.vscode-server(-insiders)?\//.test(read(path.join(proc, n, 'cmdline')))) out.add(Number(n)); } catch {}
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function openEditor(target, config, { env = process.env, platform = process.platform, dryRun = false, spawnImpl, wsl = isWsl({ env, platform }), anyway = false, waitMs = 30000, distro, extension, pids = serverPids, pause = sleep } = {}) {
  const folder = path.resolve(target);
  if (!fs.existsSync(folder)) return { started: false, error: `No such folder: ${folder}`, usage: true };
  const name = distro ?? (wsl ? wslDistro(env) : '');
  const cmd = editorCommand(folder, { command: config?.editor?.command || '', wsl, distro: name });
  const out = { folder, command: showCommand(cmd), how: cmd.how };
  const vscode = /^code(-insiders)?(\.exe|\.cmd)?$/i.test(path.basename(cmd.bin));
  const remote = wsl && vscode && !windowsDrive(folder);
  if (remote) {
    out.distro = name || null;
    const has = extension !== undefined ? extension : hasWslExtension(windowsExtensionsDir({ insiders: /insiders/i.test(cmd.bin) }));
    out.wslExtension = has;
    if (has === false && !anyway) return { ...out, started: false, missingExtension: true, error: 'VS Code on Windows does not have the WSL extension (ms-vscode-remote.remote-wsl): without it the folder opens as a network folder, not connected to the distro' };
  }
  if (dryRun) return { ...out, started: false, dryRun: true };
  const before = remote ? pids() : new Set();
  const runEnv = remote && name ? { ...env, WSL_DISTRO_NAME: name } : env;
  const r = await startDetached(cmd, { spawnImpl, env: runEnv, platform });
  if (!r.started || !remote || out.wslExtension === false) return { ...out, ...r, ...(remote ? { connected: false } : {}) };
  const end = Date.now() + waitMs;
  while (Date.now() < end) {
    if ([...pids()].some((p) => !before.has(p))) return { ...out, ...r, connected: true };
    await pause(1000);
  }
  return { ...out, ...r, connected: false };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'dry-run', 'anyway']);
  let config = {}; let root = process.cwd();
  try { ({ root, config } = loadConfig()); } catch {}
  const target = _[0] || checkoutRoot(root) || root;
  const waitMs = flags.wait !== undefined ? Math.max(0, Number(flags.wait) || 0) * 1000 : 30000;
  const r = await openEditor(target, config, { dryRun: !!flags['dry-run'], anyway: !!flags.anyway, waitMs });
  const ext = 'code --install-extension ms-vscode-remote.remote-wsl';
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else if (r.usage) console.error(r.error);
  else if (r.missingExtension) console.error(`${r.error}. Installing it is a change on the person's Windows: after their yes, run \`${ext}\` (from WSL or Windows), then open-editor.mjs again; --anyway opens the network folder as it is.`);
  else if (r.dryRun) console.log(`Would run: ${r.command} (${r.how})${r.wslExtension === false ? '; the WSL extension is missing' : ''}.`);
  else if (!r.started) console.error(`The editor did not start (${r.error}): ${r.command}. Set the command that opens a folder with config.mjs set editor.command "<editor> {path}" --user.`);
  else if (r.connected === true) console.log(`Opened ${r.folder} in VS Code, connected to WSL (distro ${r.distro}): ${r.command}.`);
  else if (r.connected === false) console.log(`VS Code started (${r.command}), but no connection to WSL showed in ${Math.round(waitMs / 1000)} s${r.wslExtension === false ? ' (the WSL extension is missing, so it opened as a network folder)' : r.wslExtension === null ? ' (the WSL extension could not be checked)' : ''}: the window may be a network folder; do not tell the person it is connected.`);
  else console.log(`Opened ${r.folder} in the editor: ${r.command} (${r.how}).`);
  process.exit(r.usage ? 2 : r.missingExtension ? 4 : r.dryRun ? 0 : !r.started ? 1 : r.connected === false ? 5 : 0);
}
