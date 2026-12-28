// The install command for one add-on on this machine, from each tool's own docs.
import { which } from './bins.mjs';
import { rtkInstall } from './rtk.mjs';
import { codegraphInstall } from './codegraph.mjs';
import { ffmpegInstall } from './ffmpeg.mjs';

export function installCommand(tool, { platform = process.platform, env = process.env, hasBrew = !!which('brew', env), hasNpm = !!which('npm', env), hasCurl = !!which('curl', env), has = (c) => !!which(c, env), root = typeof process.getuid === 'function' && process.getuid() === 0 } = {}) {
  if (tool === 'rtk') return rtkInstall({ platform, hasBrew, hasCurl });
  if (tool === 'codegraph') return codegraphInstall({ platform, hasNpm, hasCurl });
  if (tool === 'ffmpeg') return ffmpegInstall({ platform, hasBrew, has, root });
  return null;
}
