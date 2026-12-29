// Where the plugin runs: WSL (Linux inside Windows) and the Windows drives it sees under /mnt.
import fs from 'node:fs';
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

// The distro's name. WSL_DISTRO_NAME is set by WSL in a shell it starts, but a process started by systemd (a service
// such as Claude Code's Remote Control) has an empty one; `wslpath -w /` still answers \\wsl.localhost\<distro>\
// (\\wsl$\<distro>\ on older builds). Empty when neither says.
export function wslDistro(env = process.env, { run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 5000 }) } = {}) {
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

// A Windows environment variable read from WSL through interop (cmd.exe), or '' when interop is off.
export function windowsEnv(name, { run = (cmd, args) => spawnSync(cmd, args, { timeout: 5000 }) } = {}) {
  let r;
  try { r = run('cmd.exe', ['/d', '/c', `echo %${name}%`]); } catch { return ''; }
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
  try { r = run('wsl.exe', ['-l', '--running', '-q']); } catch { return null; }
  if (!r || r.error || r.status !== 0) return null;
  return decodeWslOutput(r.stdout).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}
