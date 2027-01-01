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

// What an install command does beyond installing, said in the plan line the briefing shows before the yes: a remote
// script piped to a shell runs whatever the vendor's branch holds that day, and winget's flags accept the package's
// license and the source's terms for the person.
export function installCaveats(run) {
  const out = [];
  if (/\|\s*(sh|bash|iex)\b/.test(String(run || ''))) out.push('runs the vendor\'s install script as published today, not a pinned release');
  if (/ExecutionPolicy\s+Bypass/i.test(String(run || ''))) out.push('with PowerShell\'s script policy bypassed for that one command');
  if (/--accept-package-agreements/.test(String(run || ''))) out.push('accepts the package\'s license agreement and the winget source\'s terms on the person\'s behalf');
  return out;
}
