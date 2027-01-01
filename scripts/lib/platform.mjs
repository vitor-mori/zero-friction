// Where the plugin runs: WSL (Linux inside Windows) and the Windows drives it sees under /mnt.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// True in WSL 1 or 2: WSL_DISTRO_NAME is set by WSL itself, and its kernel names Microsoft in osrelease
// ("6.6.87.2-microsoft-standard-WSL2"); a shell started with a clean environment still has the second.
export function isWsl({ env = process.env, platform = process.platform, osrelease } = {}) {
  if (platform !== 'linux') return false;
  if (env.WSL_DISTRO_NAME) return true;
  let text = osrelease;
  if (text === undefined) { try { text = fs.readFileSync('/proc/sys/kernel/osrelease', 'utf8'); } catch { text = ''; } }
  return /microsoft/i.test(text);
}

const unnamed = ({ WSL_DISTRO_NAME, ...env }) => env;

// The distro's name. WSL_DISTRO_NAME is set by WSL in a shell it starts, but a process started by systemd (a service
// such as Claude Code's Remote Control) has an empty one; `wslpath -w /` still answers \\wsl.localhost\<distro>\
// (\\wsl$\<distro>\ on older builds). Empty when neither says.
// wslpath itself fails with the variable set to an empty string, so it runs without it.
export function wslDistro(env = process.env, { run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 5000, env: unnamed(process.env) }) } = {}) {
  if (env.WSL_DISTRO_NAME) return env.WSL_DISTRO_NAME;
  let r;
  try { r = run('wslpath', ['-w', '/']); } catch { return ''; }
  if (!r || r.error || r.status !== 0) return '';
  const m = String(r.stdout || '').trim().match(/^\\\\wsl(?:\.localhost|\$)\\([^\\]+)/i);
  return m ? m[1] : '';
}

// A WSL path for a Windows one (C:\Users\v → /mnt/c/Users/v), or '' when wslpath cannot say.
export function wslPathOf(winPath, { run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 5000 }) } = {}) {
  if (!winPath) return '';
  let r;
  try { r = run('wslpath', ['-u', winPath]); } catch { return ''; }
  return r && !r.error && r.status === 0 ? String(r.stdout || '').trim() : '';
}

// `env` with the distro's name in it, for the programs the plugin starts from WSL. VS Code's `code` takes an empty
// WSL_DISTRO_NAME for "not in WSL" and then opens an empty window on Windows at every call, even `code --version`:
// Nx's daemon makes two such calls each time it starts. Returned as it came outside WSL, or when the name is known.
let distroName;
export function withWslDistro(env = process.env, { wsl = isWsl({ env }), distro = () => (distroName ??= wslDistro(env)) } = {}) {
  if (!wsl || env.WSL_DISTRO_NAME) return env;
  const name = distro();
  return name ? { ...env, WSL_DISTRO_NAME: name } : env;
}

// A program of Windows' System32 (rundll32.exe, cmd.exe, wsl.exe) by its full path, so it starts without that folder
// on PATH: a distro with appendWindowsPath=false in wsl.conf, or a session systemd started, has none of Windows' PATH.
// From WSL the Windows drives are read from /proc/mounts (any letter, any mount root). The bare name when not found.
export function windowsExe(name, { platform = process.platform, env = process.env, mounts, exists = fs.existsSync } = {}) {
  if (platform === 'win32') {
    const root = env.SystemRoot || env.SYSTEMROOT || env.windir;
    const file = root ? path.win32.join(root, 'System32', name) : '';
    return file && exists(file) ? file : name;
  }
  let text = mounts;
  if (text === undefined) { try { text = fs.readFileSync('/proc/mounts', 'utf8'); } catch { text = ''; } }
  for (const line of text.split('\n')) {
    const [, dir, type, options = ''] = line.split(' ');
    if (type !== 'drvfs' && !/(^|[,;])aname=drvfs([,;]|$)/.test(options)) continue;
    const file = path.posix.join(dir.replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))), 'Windows', 'System32', name);
    if (exists(file)) return file;
  }
  return name;
}

// A Windows environment variable read from WSL through interop (cmd.exe), or '' when interop is off.
export function windowsEnv(name, { run = (cmd, args) => spawnSync(cmd, args, { timeout: 5000 }) } = {}) {
  let r;
  try { r = run(windowsExe('cmd.exe'), ['/d', '/c', `echo %${name}%`]); } catch { return ''; }
  if (!r || r.error || r.status !== 0) return '';
  const v = decodeWslOutput(r.stdout).trim();
  return v && v !== `%${name}%` ? v : '';
}

// The Windows drive letter of a path WSL mounts from Windows (/mnt/c/Dev/x → "c"), or null.
export function windowsDrive(p) {
  const m = String(p || '').match(/^\/mnt\/([a-z])(?:\/|$)/i);
  return m ? m[1].toLowerCase() : null;
}

// wsl.exe prints UTF-16LE through interop (NUL bytes between the letters); older builds and WSL_UTF8=1 print UTF-8.
export function decodeWslOutput(buf) {
  if (!buf || !buf.length) return '';
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf));
  const utf16 = (b[0] === 0xff && b[1] === 0xfe) || (b.length > 1 && b[1] === 0 && b[0] !== 0);
  return (utf16 ? b.toString('utf16le') : b.toString('utf8')).replace(/^\uFEFF/, '').replace(/\0/g, '');
}

// The distros running now (`wsl.exe -l --running -q`), or null when wsl.exe cannot be reached (interop off, not WSL).
export function runningDistros({ run = (cmd, args) => spawnSync(cmd, args, { timeout: 5000 }) } = {}) {
  let r;
  try { r = run(windowsExe('wsl.exe'), ['-l', '--running', '-q']); } catch { return null; }
  if (!r || r.error || r.status !== 0) return null;
  return decodeWslOutput(r.stdout).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}
