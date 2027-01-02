// The processes serve.mjs starts: run in the background in their own process group (they outlive the call that
// started them), output to a log, pid recorded in git's common folder so status and stop find them from any later
// call. Only recorded processes are ever stopped, and only while the pid is still the one recorded: the record carries
// the boot and the process's start time, since after a reboot the same pid can be anyone's.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { gitCommonDir, alive, spawnCmd } from '../../lib/run.mjs';
import { samePath } from '../../lib/worktree-paths.mjs';
import { pause } from './probe.mjs';
import { withoutCredentials } from '../../lib/plugin-options.mjs';
import { withWslDistro } from '../../lib/platform.mjs';

// <git-common-dir>/zero-friction/serve, shared by every checkout of the repository (files carry the slot); outside
// git, a folder in the system temp named after the root.
export function stateDir(root) {
  const common = gitCommonDir(root);
  if (common) return path.join(common, 'zero-friction', 'serve');
  return path.join(os.tmpdir(), 'zero-friction-serve', crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 12));
}

const safe = (name) => String(name).replace(/[^\w.-]/g, '_');
export const filesOf = (root, slot, name) => {
  const base = path.join(stateDir(root), `${slot}-${safe(name)}`);
  return { record: `${base}.json`, log: `${base}.log` };
};

export function readRecord(root, slot, name) {
  try { return JSON.parse(fs.readFileSync(filesOf(root, slot, name).record, 'utf8')); } catch { return null; }
}
export function dropRecord(root, slot, name) { try { fs.rmSync(filesOf(root, slot, name).record, { force: true }); } catch {} }

// This checkout's records: [{ name, pid, ... }].
export function records(root, slot) {
  const dir = stateDir(root);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.startsWith(`${slot}-`) && f.endsWith('.json')).map((f) => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; }
  }).filter((r) => r && (!r.checkout || samePath(r.checkout, root)));
}

// Starts `command` through the system shell, detached: POSIX gives it a session and process group of its own (the
// pid is the group), Windows a process group with no window (cmd.exe, whose tree taskkill /T stops). The log is
// written from the start; the returned child tells the caller when the command exits early.
// The plugin's tokens are left out of the server's environment; from WSL the distro's name is in it (withWslDistro).
export function startDetached(root, slot, u, { env = process.env } = {}) {
  const { record, log } = filesOf(root, slot, u.name);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const fd = fs.openSync(log, 'w');
  fs.writeSync(fd, `# ${new Date().toISOString()} ${u.start}\n`);
  let child;
  try {
    child = spawn(u.start, { cwd: root, env: { ...withWslDistro(withoutCredentials(env)), ...u.env }, shell: true, detached: true, windowsHide: true, stdio: ['ignore', fd, fd] });
  } finally { fs.closeSync(fd); }
  child.exit = null;
  child.on('error', (e) => { child.exit = { code: 1, error: e.message }; });
  child.on('exit', (code, signal) => { child.exit = { code: code ?? 1, signal }; });
  child.unref();
  const rec = { name: u.name, pid: child.pid, ...identity(child.pid), port: u.port, url: u.url, log, start: u.start, checkout: root, slot, startedAt: new Date().toISOString() };
  fs.writeFileSync(record, JSON.stringify(rec, null, 2) + '\n');
  return { child, rec };
}

// A process that exists and has not ended. On Linux a process that ended but was never reaped (a container whose
// first process reaps nothing) still answers kill 0, so /proc tells.
export function running(pid) {
  if (!pid || !alive(pid)) return false;
  if (process.platform !== 'linux') return true;
  try { return !/^\d+ \(.*\) Z/s.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return true; }
}

// When this machine booted, in ms. Computed from the clock, so it moves when the clock is set or drifts against the
// uptime (WSL's did by 8 minutes): compared with a slack, and only where the boot's id cannot be read.
export const bootTime = () => Date.now() - os.uptime() * 1000;
const BOOT_SLACK_MS = 60000;

// This boot's id: Linux (WSL included) gives each boot a random one, which no clock moves. Null elsewhere.
export function bootId({ file = '/proc/sys/kernel/random/boot_id' } = {}) {
  if (process.platform !== 'linux') return null;
  try { return fs.readFileSync(file, 'utf8').trim() || null; } catch { return null; }
}

// When the process started, as text compared only with itself: Linux the start in clock ticks since boot
// (/proc/<pid>/stat field 22), Windows the creation time from PowerShell, else `ps -o lstart=`. Null when unreadable.
export function startOf(pid) {
  if (!pid) return null;
  try {
    if (process.platform === 'linux') {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const ticks = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
      return ticks ? `ticks:${ticks}` : null;
    }
    const r = process.platform === 'win32'
      ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${Number(pid)} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`], { encoding: 'utf8', timeout: 15000, windowsHide: true })
      : spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000, env: { ...process.env, LC_ALL: 'C' } });
    const out = r.status === 0 ? (r.stdout || '').trim() : '';
    return out || null;
  } catch { return null; }
}

export const identity = (pid) => ({ boot: Math.round(bootTime()), bootId: bootId(), procStart: startOf(pid) });

// Whether a record's pid is still the process this script started: 'own', 'gone' (no such process) or 'other' (a
// process of another boot, or one that started at another time, so the pid was reused). The boot is told by its id
// where the record and this machine have one (Linux), else by the clock; a record with neither is 'other'. With a
// start time that cannot be read now, the boot alone decides.
export function ownership(rec, { id = bootId() } = {}) {
  if (!rec?.pid || !running(rec.pid)) return 'gone';
  if (rec.bootId && id) { if (rec.bootId !== id) return 'other'; }
  else if (!Number.isFinite(rec.boot) || Math.abs(bootTime() - rec.boot) > BOOT_SLACK_MS) return 'other';
  if (!rec.procStart) return 'own';
  const now = startOf(rec.pid);
  if (!now) return running(rec.pid) ? 'own' : 'gone';
  return now === rec.procStart ? 'own' : 'other';
}

// Stops a recorded process and everything it started: taskkill /T /F on Windows; on POSIX SIGTERM to its process
// group, then SIGKILL after 5 seconds. The caller checks ownership() first.
export async function stopTree(pid) {
  if (!running(pid)) return false;
  if (process.platform === 'win32') {
    spawnCmd('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch {} }
    for (let i = 0; i < 50 && running(pid); i++) await pause(100);
    if (running(pid)) { try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch {} } }
  }
  for (let i = 0; i < 30 && running(pid); i++) await pause(100);
  return true;
}

export function tail(log, lines = 30) {
  try { return fs.readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean).slice(-lines).join('\n'); } catch { return ''; }
}
