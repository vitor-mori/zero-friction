#!/usr/bin/env node
// Checks that this machine can record evidence videos: Playwright in the project; how it records (its
// screencast from 1.59, which can write mp4 with Chromium's own encoder, or recordVideo, which needs Playwright's
// ffmpeg build in its browsers cache); ffmpeg on PATH, which joins the scenes, makes H.264 mp4 and gif, and adds
// music, and lays captions and cards at fixed places; and the music file when one is set.
// The ffmpeg build is downloaded once per machine and Playwright version, CI included; it is not the system ffmpeg.
// The system ffmpeg is installed by setup (addons.mjs, add-on ffmpeg); a configured path that no longer exists is
// reported and the next ffmpeg found is used.
// Usage: check-recorder.mjs [--root dir] [--json]
// Exit 0 ready; 1 Playwright's ffmpeg is missing (prints the install command); 3 Playwright is not installed;
// 4 video is turned off in the config (nothing to check).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { evidenceSettings } from '../lib/evidence.mjs';
import { audioCheck, ffmpegSource, staleNotes, INSTALL_HINT } from './audio.mjs';

export const SCREENCAST_FROM = [1, 59];
export function playwrightVersion(core) {
  try { return JSON.parse(fs.readFileSync(path.join(core, 'package.json'), 'utf8')).version.split('.').map(Number); } catch { return null; }
}
const hasScreencast = (v) => !!v && (v[0] > SCREENCAST_FROM[0] || (v[0] === SCREENCAST_FROM[0] && v[1] >= SCREENCAST_FROM[1]));

export const INSTALL = 'npx playwright install ffmpeg';

// Where Playwright keeps its browsers and its ffmpeg build, as its docs describe.
export function browsersPath({ env = process.env, platform = process.platform, home = os.homedir(), coreDir = null } = {}) {
  const custom = env.PLAYWRIGHT_BROWSERS_PATH;
  if (custom === '0') return coreDir ? path.join(coreDir, '.local-browsers') : null;
  if (custom) return path.resolve(custom);
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'ms-playwright');
  if (platform === 'darwin') return path.join(home, 'Library', 'Caches', 'ms-playwright');
  return path.join(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'ms-playwright');
}

export function hasFfmpegBuild(dir) {
  if (!dir || !fs.existsSync(dir)) return false;
  return fs.readdirSync(dir, { withFileTypes: true }).some((e) => e.isDirectory() && /^ffmpeg[-_]/.test(e.name)
    && fs.readdirSync(path.join(dir, e.name)).length > 0);
}

function playwrightCore(root) {
  const req = createRequire(path.join(root, 'package.json'));
  for (const name of ['playwright-core/package.json', 'playwright/package.json', '@playwright/test/package.json']) {
    try { const p = path.dirname(req.resolve(name)); return name.startsWith('playwright-core') ? p : path.join(p, '..', 'playwright-core'); } catch {}
  }
  return null;
}

const systemFfmpeg = (root, config, layers) => ffmpegSource({ root, config, layers });

export function checkRecorder(root, { env = process.env, platform = process.platform, home = os.homedir(), system = systemFfmpeg, findCore = playwrightCore, version = playwrightVersion, sound = audioCheck } = {}) {
  const { config, layers } = loadConfig(root);
  const settings = evidenceSettings(config);
  if (!settings.video.enabled) return { code: 4, video: false, message: 'Video is turned off (evidence.video.enabled is false); nothing to check.' };
  const got = system(root, config, layers);
  const found = typeof got === 'boolean' ? { bin: got ? 'ffmpeg' : null, stale: [] } : got;
  const stale = staleNotes({ bin: found?.bin || null, stale: found?.stale || [] });
  const core = findCore(root);
  if (!core) return { code: 3, video: true, playwright: false, systemFfmpeg: !!found?.bin, ffmpegPath: found?.bin || null, message: [...stale, 'Playwright is not installed in this project, so evidence uses screenshots only. Install it only with the person\'s yes.'].join('\n') };
  const cache = browsersPath({ env, platform, home, coreDir: core });
  const ffmpeg = hasFfmpegBuild(cache);
  const v = version(core);
  const screencast = hasScreencast(v);
  const onPath = !!found?.bin;
  const notes = [...stale];
  // With the screencast, Chromium writes mp4 itself, so the ffmpeg build is no longer required.
  const canRecord = ffmpeg || screencast;
  if (!canRecord) notes.push(`Playwright's ffmpeg is missing from ${cache}: videos become a strip of numbered frames. Install with \`${INSTALL}\` (once per machine and Playwright version, CI included), or update Playwright to 1.59 or newer.`);
  if (!onPath) notes.push(`ffmpeg is not found (PATH, ZF_FFMPEG, evidence.ffmpeg or the ffmpeg-static package): scenes stay separate videos, captions and cards are drawn on the page instead of in a fixed band, there is no music, and ${settings.video.format === 'webm' ? 'the video' : `instead of ${settings.video.format} the video`} stays as recorded${screencast && !ffmpeg ? ' (AV1 mp4, which Safari and some players do not open)' : ''}. ${INSTALL_HINT}.`);
  const s = sound(settings, { root, stale: () => [] });
  if (s.code) notes.push(s.message);
  return { code: canRecord ? 0 : 1, video: true, playwright: true, playwrightVersion: v ? v.join('.') : null, recorder: screencast ? 'screencast' : ffmpeg ? 'recordVideo' : 'frames', browsersPath: cache, ffmpeg, format: settings.video.format, systemFfmpeg: onPath,
    ffmpegPath: found?.bin || null, music: s.music || null, install: canRecord ? null : INSTALL,
    message: notes.length ? notes.join('\n') : 'Ready to record evidence videos.' };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const r = checkRecorder(path.resolve(flags.root || process.cwd()));
  console.log(flags.json ? JSON.stringify(r) : r.message);
  process.exit(r.code);
}
