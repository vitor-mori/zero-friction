// rtk, which compacts shell output: found, installed, and wired as the plugin's Bash hook or RTK's own global hook.
import fs from 'node:fs';
import path from 'node:path';
import { spawnCmd } from '../../lib/run.mjs';
import { which, runOut } from './bins.mjs';

// Install command for this machine, from rtk's own docs. Never `cargo install rtk`: that crate is another tool.
export function rtkInstall({ platform, hasBrew, hasCurl }) {
  if (platform === 'win32') return 'winget install --id rtk-ai.rtk -e --accept-package-agreements --accept-source-agreements';
  if (hasBrew && platform === 'darwin') return 'brew install rtk';
  if (hasCurl) return 'curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/refs/heads/master/install.sh | sh';
  return hasBrew ? 'brew install rtk' : null;
}

export function checkRtk({ env, dirs, claudeHome }) {
  const rtkBin = which('rtk', env, dirs);
  // A crate on crates.io is also called rtk: the real one answers `rtk gain`.
  const rtkReal = rtkBin ? runOut(rtkBin, ['gain'], { env }).ok || /\bgain\b/.test(runOut(rtkBin, ['--help'], { env }).out) : false;
  // Probed by output, not exit code: rtk rewrite prints the rewritten command and may exit non-zero.
  const rtkRewrite = rtkBin && rtkReal ? /^rtk\s+git status\b/.test(spawnCmd(rtkBin, ['rewrite', 'git status'], { encoding: 'utf8', timeout: 5000, env }).stdout?.trim() || '') : false;
  const globalSettings = fs.existsSync(path.join(claudeHome, 'settings.json')) ? fs.readFileSync(path.join(claudeHome, 'settings.json'), 'utf8') : '';
  return { bin: rtkBin, real: !!rtkReal, version: rtkBin ? runOut(rtkBin, ['--version'], { env }).out.split('\n')[0] : null, rewrite: !!rtkRewrite, globalHook: /rtk/.test(globalSettings) || fs.existsSync(path.join(claudeHome, 'hooks', 'rtk-rewrite.sh')) };
}

export function planRtk(state, a, cmdOf) {
  const steps = [];
  if (!state.rtk.bin || !state.rtk.real) {
    const run = cmdOf('rtk');
    steps.push(run ? { addon: 'rtk', kind: 'install', run, why: state.rtk.bin ? 'the rtk on PATH is another tool (no `rtk gain`)' : 'not installed' } : { addon: 'rtk', kind: 'note', why: 'no installer for this machine: install rtk by hand from github.com/rtk-ai/rtk' });
  }
  const mode = a.rtk.mode === 'auto' ? (state.rtk.rewrite || !state.rtk.bin ? 'plugin-hook' : 'global') : a.rtk.mode;
  if (mode === 'global' && !state.rtk.globalHook) steps.push({ addon: 'rtk', kind: 'wire', run: 'rtk init -g --hook-only --auto-patch', why: 'global hook, without the long command list (changes ~/.claude/settings.json for every project)' });
  if (mode === 'plugin-hook') steps.push({ addon: 'rtk', kind: 'note', why: 'the plugin rewrites Bash commands through `rtk rewrite` in this project only; nothing global is written' });
  return steps;
}
