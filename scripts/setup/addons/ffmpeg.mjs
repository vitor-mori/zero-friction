// ffmpeg, which evidence videos need: wanted when the project records them, installed with the system's package
// manager, and a stale configured path reported.
import { evidenceSettings } from '../../lib/evidence.mjs';
import { unsetHint } from '../../evidence/audio.mjs';
import { addonsConfig } from './settings.mjs';

// Whether this project records evidence videos, so ffmpeg is wanted when addons.ffmpeg.enabled is unset ("auto").
export const recordsVideo = (config) => {
  const ui = config.ui || {};
  const hasUi = !!ui.storybookUrl || (Array.isArray(ui.playgrounds) ? ui.playgrounds.length > 0 : !!ui.playgrounds);
  return hasUi && evidenceSettings(config).video.enabled !== false;
};
export const wantsFfmpeg = (config) => {
  const e = addonsConfig(config).ffmpeg.enabled;
  return e === true || (e !== false && recordsVideo(config));
};

// ffmpeg through the system's package manager. On Linux the command runs as root or through `sudo -n`, which fails at
// once instead of waiting for a password the unattended apply cannot type; the note then says to run it by hand.
// Fedora's own repos ship ffmpeg-free, without the H.264 encoder evidence mp4 needs: RPM Fusion's ffmpeg is required.
export function ffmpegInstall({ platform = process.platform, hasBrew = false, has = () => false, root = false } = {}) {
  if (platform === 'win32') {
    if (has('winget')) return 'winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements';
    if (has('scoop')) return 'scoop install ffmpeg';
    if (has('choco')) return 'choco install ffmpeg -y';
    return null;
  }
  if (platform === 'darwin') return hasBrew ? 'brew install ffmpeg' : null;
  const su = root ? '' : has('sudo') ? 'sudo -n ' : null;
  if (su !== null) {
    if (has('apt-get')) return `${su}apt-get update && ${su}env DEBIAN_FRONTEND=noninteractive apt-get install -y ffmpeg`;
    if (has('dnf')) return `${su}dnf install -y ffmpeg`;
    if (has('pacman')) return `${su}pacman -S --noconfirm ffmpeg`;
    if (has('zypper')) return `${su}zypper --non-interactive install ffmpeg`;
    if (has('apk')) return `${su}apk add ffmpeg`;
  }
  return hasBrew ? 'brew install ffmpeg' : null;
}

export const FFMPEG_BY_HAND = 'install ffmpeg by hand (Windows: winget install Gyan.FFmpeg; macOS: brew install ffmpeg; Linux: the distribution\'s ffmpeg package, RPM Fusion on Fedora) or point evidence.ffmpeg in the user file to one';

export function planFfmpeg(state, cmdOf) {
  const steps = [];
  for (const st of state.ffmpeg?.stale || []) steps.push({ addon: 'ffmpeg', kind: 'note', why: `${st.from} points to ${st.path}, which no longer exists; ${state.ffmpeg.bin ? `using ${state.ffmpeg.bin} instead` : 'ignored'}; fix, after the person's yes: ${unsetHint(st)}` });
  if (!state.ffmpeg?.bin) { const run = cmdOf('ffmpeg'); steps.push(run ? { addon: 'ffmpeg', kind: 'install', run, why: 'not found: evidence videos need it to join scenes, lay texts, make mp4 and add music' } : { addon: 'ffmpeg', kind: 'note', why: `no package manager found: ${FFMPEG_BY_HAND}` }); }
  return steps;
}
