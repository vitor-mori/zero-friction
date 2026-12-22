#!/usr/bin/env node
// Sound for evidence videos: narration with a local text-to-speech engine (no cloud service), a generated or
// project-supplied background track, and the mix onto the video. Everything here needs ffmpeg on PATH.
// Usage:
//   audio.mjs check [--json]                         which engine narrates on this machine, and whether ffmpeg is there
//   audio.mjs say "<text>" --out <file.wav> [--json] tries the engine (writes a short clip)
// Exit 0 ready; 1 something the config asks for is missing (printed); 2 bad usage.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { evidenceSettings } from '../lib/evidence.mjs';
import { createRequire } from 'node:module';
import { ttsCommand, synthMusicArgs, mixArgs, parseDuration } from '../lib/video-script.mjs';

const win = process.platform === 'win32';

// Which ffmpeg to run: ZF_FFMPEG or FFMPEG_PATH, then evidence.ffmpeg in the config (a path; the user file is the
// place for it, since it is this machine's), then the ffmpeg-static package when the project has it, then PATH.
// ffprobe is never needed.
export function findFfmpeg({ env = process.env, config = null, root = process.cwd(), runs = (b) => spawnSync(b, ['-version'], { stdio: 'ignore' }).status === 0 } = {}) {
  const cands = [env.ZF_FFMPEG, env.FFMPEG_PATH, config?.evidence?.ffmpeg];
  try { const p = createRequire(path.join(root, 'package.json'))('ffmpeg-static'); if (typeof p === 'string') cands.push(p); } catch { /* not installed */ }
  cands.push('ffmpeg');
  for (const c of cands.filter(Boolean)) if (runs(c)) return c;
  return null;
}

let bin;
const ffbin = () => {
  if (bin === undefined) {
    let config = null;
    try { config = loadConfig().config; } catch { /* outside a project */ }
    bin = findFfmpeg({ config });
  }
  return bin;
};

export function has(cmd) {
  const probe = win ? spawnSync('where', [cmd], { stdio: 'ignore' }) : spawnSync('sh', ['-c', `command -v "${cmd.replace(/"/g, '')}"`], { stdio: 'ignore' });
  return probe.status === 0;
}

export const hasFfmpeg = () => !!ffbin();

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

// Writes text as speech to out (a wav). Returns { file, seconds } or { error }.
export function speak(text, out, audio, { check = has } = {}) {
  const c = ttsCommand({ setting: audio.tts, has: check, text, out, lang: audio.lang, voice: audio.voice, piperModel: audio.piperModel });
  if (!c) return { error: 'no text-to-speech engine on this machine (macOS say, Windows speech, piper or espeak-ng), and evidence.audio.tts sets no command' };
  const r = spawnSync(c.cmd, c.args, { input: c.stdin, encoding: 'utf8', timeout: 60000 });
  if (r.status !== 0 || !fs.existsSync(c.out)) return { error: `${c.engine} failed: ${(r.stderr || r.error?.message || '').trim().slice(0, 200)}` };
  let file = c.out;
  if (!file.endsWith('.wav')) { // say writes aiff: one format for the mix
    const wav = file.replace(/\.\w+$/, '.wav');
    if (ffmpeg(['-y', '-i', file, wav]).ok) file = wav;
  }
  return { file, seconds: duration(file), engine: c.engine };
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

// Puts narration and music on the video. Returns { file } or { error } (the silent video stays usable).
export function addSound({ video, out, seconds, narration, music, audio, format }) {
  const args = mixArgs({ video, out, seconds, narration, music, musicVolume: audio.musicVolume, format });
  if (!args) return { error: 'nothing to mix' };
  const r = ffmpeg(args);
  return r.ok ? { file: out } : { error: `ffmpeg could not mix the sound: ${r.error}` };
}

export function audioCheck(settings, { check = has, ff = hasFfmpeg } = {}) {
  const a = settings.audio;
  const wants = { narration: !!a.narration, music: a.music && a.music !== 'none' ? a.music : '' };
  const engine = ttsCommand({ setting: a.tts, has: check, text: 'x', out: 'x.wav', lang: a.lang, voice: a.voice, piperModel: a.piperModel });
  const ffmpegOk = ff();
  const notes = [];
  if ((wants.narration || wants.music) && !ffmpegOk) notes.push('Sound needs ffmpeg (on PATH, ZF_FFMPEG, evidence.ffmpeg or the ffmpeg-static package); videos stay silent without it.');
  if (wants.narration && !engine) notes.push('Narration is on but no text-to-speech engine was found: macOS has say, Windows has its own speech, Linux needs piper (with evidence.audio.piperModel) or espeak-ng; or set evidence.audio.tts to a command with {text} and {out}. Captions still show on screen.');
  return { code: notes.length ? 1 : 0, ...wants, engine: engine?.engine || null, ffmpeg: ffmpegOk, message: notes.join('\n') || (wants.narration || wants.music ? 'Ready to add sound.' : 'Sound is off (evidence.audio).') };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const { config } = loadConfig();
  const settings = evidenceSettings(config);
  if (_[0] === 'check') {
    const r = audioCheck(settings);
    console.log(flags.json ? JSON.stringify(r) : r.message);
    process.exit(r.code);
  }
  if (_[0] === 'say' && _[1] && typeof flags.out === 'string') {
    const r = speak(_[1], path.resolve(flags.out), settings.audio);
    console.log(flags.json ? JSON.stringify(r) : r.error || `${r.file} (${r.seconds.toFixed(1)} s, ${r.engine})`);
    process.exit(r.error ? 1 : 0);
  }
  console.error('Usage: audio.mjs check [--json] | audio.mjs say "<text>" --out <file.wav> [--json]');
  process.exit(2);
}
