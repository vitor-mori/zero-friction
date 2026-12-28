// Finding an add-on's program on this machine, also where installers put it before PATH knows it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnCmd } from '../../lib/run.mjs';

const IS_WIN = process.platform === 'win32';

// Where installers put binaries even before PATH knows them.
// winget links portable packages (Gyan.FFmpeg among them) in WinGet\Links; Scoop keeps shims in ~/scoop/shims.
export const extraBinDirs = (home = os.homedir(), env = process.env, platform = process.platform) => [
  path.join(home, '.local', 'bin'), path.join(home, '.cargo', 'bin'), path.join(home, '.codegraph', 'bin'),
  ...(platform === 'win32' ? [path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links'), path.join(home, 'scoop', 'shims'), path.join(env.ProgramData || 'C:\\ProgramData', 'chocolatey', 'bin')] : []),
  ...(platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : []),
];

export function which(cmd, env = process.env, dirs = []) {
  const exts = IS_WIN ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';').concat('') : [''];
  for (const dir of [...String(env.PATH || '').split(path.delimiter), ...dirs].filter(Boolean)) {
    for (const ext of exts) {
      const p = path.join(dir, cmd + ext.toLowerCase());
      try { if (fs.statSync(p).isFile()) return p; } catch {}
    }
  }
  return null;
}

// A program's output and whether it exited 0, with a time limit.
export const runOut = (bin, args, opts = {}) => {
  const r = spawnCmd(bin, args, { encoding: 'utf8', timeout: 20000, ...opts });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
};
