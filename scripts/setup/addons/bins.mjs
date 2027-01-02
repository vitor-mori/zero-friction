// Finding an add-on's program on this machine, also where installers put it before PATH knows it.
import os from 'node:os';
import path from 'node:path';
import { spawnCmd, findOnPath } from '../../lib/run.mjs';

// Where installers put binaries even before PATH knows them.
// winget links portable packages (Gyan.FFmpeg among them) in WinGet\Links; Scoop keeps shims in ~/scoop/shims.
export const extraBinDirs = (home = os.homedir(), env = process.env, platform = process.platform) => [
  path.join(home, '.local', 'bin'), path.join(home, '.cargo', 'bin'), path.join(home, '.codegraph', 'bin'),
  ...(platform === 'win32' ? [path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links'), path.join(home, 'scoop', 'shims'), path.join(env.ProgramData || 'C:\\ProgramData', 'chocolatey', 'bin')] : []),
  ...(platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : []),
];

// The program on PATH (Path on Windows, with PATHEXT), then in `dirs`: run.mjs findOnPath for both.
export function which(cmd, env = process.env, dirs = [], platform = process.platform) {
  const sep = platform === 'win32' ? ';' : path.delimiter;
  return findOnPath(cmd, env, platform) || (dirs.length ? findOnPath(cmd, { PATHEXT: env.PATHEXT, PATH: dirs.filter(Boolean).join(sep) }, platform) : null);
}

// A program's output and whether it exited 0, with a time limit.
export const runOut = (bin, args, opts = {}) => {
  const r = spawnCmd(bin, args, { encoding: 'utf8', timeout: 20000, ...opts });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
};
