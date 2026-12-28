// The codegraph daemon a session started in a worktree, stopped before the worktree is removed.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { alive, sleep } from '../run.mjs';

// Whether `pid` is codegraph's daemon for `wt`: its own registry (~/.codegraph/daemons) says so, or the process is a
// codegraph one. A pid file left from a crash can name a pid the system gave to another program since.
export function isCodegraphDaemon(pid, wt, { home = os.homedir(), platform = process.platform } = {}) {
  const reg = path.join(home, '.codegraph', 'daemons');
  try {
    for (const f of fs.readdirSync(reg)) {
      try { const r = JSON.parse(fs.readFileSync(path.join(reg, f), 'utf8')); if (Number(r.pid) === pid && r.root && path.resolve(r.root).toLowerCase() === path.resolve(wt).toLowerCase()) return true; } catch {}
    }
  } catch {}
  if (platform === 'linux') { try { return /codegraph/.test(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8')); } catch { return false; } }
  if (platform === 'win32') return /codegraph/i.test(spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).stdout || '');
  return /codegraph/.test(spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).stdout || '');
}

// Stops the codegraph daemon a session started in the worktree (codegraph serve --mcp keeps its index open, and on
// Windows git cannot delete the folder while it runs). The daemon's pid is in .codegraph/daemon.pid; it shuts down on
// SIGTERM. Returns 'stopped', 'none', or a reason it was left alone.
export function stopCodegraph(wt, { wait = 5000, home = os.homedir(), platform = process.platform } = {}) {
  const f = path.join(wt, '.codegraph', 'daemon.pid');
  if (!fs.existsSync(f)) return 'none';
  const raw = fs.readFileSync(f, 'utf8');
  let pid = null;
  try { pid = Number(JSON.parse(raw).pid); } catch { pid = Number((raw.match(/\d+/) || [])[0]); }
  if (!pid || pid === process.pid || !alive(pid)) return 'none';
  if (!isCodegraphDaemon(pid, wt, { home, platform })) return `pid ${pid} in .codegraph/daemon.pid is not codegraph's; left alone`;
  try { process.kill(pid, 'SIGTERM'); } catch { return 'none'; }
  const end = Date.now() + wait;
  while (alive(pid) && Date.now() < end) sleep(100);
  if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch {} sleep(300); }
  return alive(pid) ? `codegraph daemon ${pid} did not stop` : 'stopped';
}
