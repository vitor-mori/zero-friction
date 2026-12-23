#!/usr/bin/env node
// ffmpeg for evidence videos, and their optional sound: a generated or project-supplied background track mixed
// onto the video. There is no narration: the texts on screen carry the story.
// Usage: audio.mjs check [--json]   whether ffmpeg is there and the music the config asks for can be used
// Exit 0 ready; 1 something the config asks for is missing (printed); 2 bad usage.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, originOf } from '../lib/config.mjs';
import { evidenceSettings } from '../lib/evidence.mjs';
import { createRequire } from 'node:module';
import { synthMusicArgs, mixArgs, parseDuration } from '../lib/video-script.mjs';


// Which ffmpeg to run: ZF_FFMPEG or FFMPEG_PATH, then evidence.ffmpeg in the config (a path; the user file is the
// place for it, since it is this machine's), then the ffmpeg-static package when the project has it, then PATH, then
// the folders package managers link into before a new shell knows them (winget's Links, Scoop's shims, Homebrew).
// A configured path that no longer exists (an old tool folder deleted) is reported as stale and skipped, so the next
// one is used instead of failing. ffprobe is never needed.
export const ffmpegDirs = ({ env = process.env, platform = process.platform, home = os.homedir() } = {}) => platform === 'win32'
  ? [path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links'), path.join(home, 'scoop', 'shims'), path.join(env.ProgramData || 'C:\\ProgramData', 'chocolatey', 'bin')]
  : platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : [];
const looksLikePath = (c) => path.isAbsolute(c) || /[\\/]/.test(c);
const defaultRuns = (b) => spawnSync(b, ['-version'], { stdio: 'ignore', timeout: 10000 }).status === 0;

export function ffmpegSource({ env = process.env, config = null, layers = null, root = process.cwd(), dirs = ffmpegDirs({ env }), runs = defaultRuns, exists = fs.existsSync } = {}) {
  const cands = [['ZF_FFMPEG', env.ZF_FFMPEG], ['FFMPEG_PATH', env.FFMPEG_PATH], ['evidence.ffmpeg', config?.evidence?.ffmpeg]];
  try { const p = createRequire(path.join(root, 'package.json'))('ffmpeg-static'); if (typeof p === 'string') cands.push(['ffmpeg-static', p]); } catch { /* not installed */ }
  cands.push(['PATH', 'ffmpeg']);
  for (const d of dirs) for (const n of ['ffmpeg', 'ffmpeg.exe']) cands.push([d, path.join(d, n)]);
  const stale = [];
  for (const [from, c] of cands) {
    if (!c) continue;
    const configured = !['PATH', 'ffmpeg-static'].includes(from) && !dirs.includes(from);
    if (runs(c)) return { bin: c, source: dirs.includes(from) ? 'installer folder' : from, stale };
    // evidence.ffmpeg names the file that sets it (user or project), so the fix names the right one.
    if (configured && looksLikePath(c) && !exists(c)) stale.push(from === 'evidence.ffmpeg' ? { from, path: c, layer: (layers && originOf(layers, 'evidence.ffmpeg')?.layer) || 'user' } : { from, path: c });
  }
  return { bin: null, source: null, stale };
}

export const findFfmpeg = (opts = {}) => ffmpegSource(opts).bin;

// One line per configured path that no longer exists, with what is used instead.
export const unsetHint = (s) => s.from === 'evidence.ffmpeg'
  ? `config.mjs unset evidence.ffmpeg --${s.layer === 'project' ? 'project' : 'user'}${s.layer === 'project' ? ' (a path of one machine does not belong in the project file; the user file is its place)' : ''}`
  : `unset ${s.from} in the environment`;
export const staleNotes = ({ bin, stale }) => stale.map((s) => `${s.from} points to ${s.path}, which no longer exists; ${bin ? `using ${bin} instead` : 'ignored'}. Fix, after the person's yes: ${unsetHint(s)}.`);

let found;
const source = () => {
  if (found === undefined) {
    let config = null;
    let root = process.cwd();
    let layers = null;
    try { ({ config, root, layers } = loadConfig()); } catch { /* outside a project */ }
    found = ffmpegSource({ config, root, layers });
  }
  return found;
};
const ffbin = () => source().bin;

export const hasFfmpeg = () => !!ffbin();
// Notes about stale configured paths, for the scripts that report what they used.
export const ffmpegNotes = () => staleNotes(source());

export function ffmpeg(args) {
  if (!ffbin()) return { ok: false, error: 'ffmpeg not found' };
  const r = spawnSync(ffbin(), ['-hide_banner', '-loglevel', 'error', ...args], { encoding: 'utf8' });
  return { ok: r.status === 0, error: (r.stderr || '').trim().split('\n').slice(-3).join(' ') };
}

// Duration in seconds, from ffmpeg's own header (0 when it cannot read the file).
export function duration(file) {
  if (!ffbin()) return 0;
  const r = spawnSync(ffbin(), ['-hide_banner', '-i', file], { encoding: 'utf8' });
  return parseDuration(r.stderr);
}

// The background track for a video of this length: generated, a project file, or none.
export function musicFor(audio, seconds, tmpDir, root) {
  if (!audio.music || audio.music === 'none') return { file: '' };
  if (audio.music === 'synth') {
    const out = path.join(tmpDir, 'music.wav');
    const r = ffmpeg(synthMusicArgs(seconds + 1, out));
    return r.ok ? { file: out } : { file: '', error: `could not generate the track: ${r.error}` };
  }
  const f = path.resolve(root, audio.music);
  return fs.existsSync(f) ? { file: f } : { file: '', error: `evidence.audio.music points to ${audio.music}, which does not exist` };
}

// Puts the music under the video. Returns { file } or { error } (the silent video stays usable).
export function addSound({ video, out, seconds, music, audio, format }) {
  const args = mixArgs({ video, out, seconds, music, musicVolume: audio.musicVolume, format });
  if (!args) return { error: 'nothing to mix' };
  const r = ffmpeg(args);
  return r.ok ? { file: out } : { error: `ffmpeg could not mix the sound: ${r.error}` };
}

export const INSTALL_HINT = 'Install it with `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/addons.mjs" apply --only ffmpeg` (winget, Homebrew or the system package manager), after the person\'s yes';

export function audioCheck(settings, { ff = hasFfmpeg, root = process.cwd(), stale = ffmpegNotes } = {}) {
  const a = settings.audio;
  const music = a.music && a.music !== 'none' ? a.music : '';
  const ffmpegOk = ff();
  const warnings = stale();
  const notes = [];
  if (music && !ffmpegOk) notes.push(`Music needs ffmpeg (on PATH, ZF_FFMPEG, evidence.ffmpeg or the ffmpeg-static package); videos stay silent without it. ${INSTALL_HINT}.`);
  if (music && music !== 'synth' && !fs.existsSync(path.resolve(root, music))) notes.push(`evidence.audio.music points to ${music}, which does not exist.`);
  // A stale configured path is a warning: the next ffmpeg found is used, so nothing fails because of it.
  return { code: notes.length ? 1 : 0, music, ffmpeg: ffmpegOk, warnings, message: [...warnings, ...notes].join('\n') || (music ? 'Ready to add music.' : 'No sound (evidence.audio.music is none).') };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  const settings = evidenceSettings(config);
  if (_[0] === 'check') {
    const r = audioCheck(settings, { root });
    console.log(flags.json ? JSON.stringify(r) : r.message);
    process.exit(r.code);
  }
  console.error('Usage: audio.mjs check [--json]');
  process.exit(2);
}
