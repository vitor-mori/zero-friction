#!/usr/bin/env node
// Checks that this machine can record evidence videos: Playwright in the project, Playwright's own ffmpeg
// build in its browsers cache (what recordVideo needs), and ffmpeg on PATH when video.format is mp4 or gif.
// The ffmpeg build is downloaded once per machine and Playwright version, CI included; it is not the system ffmpeg.
// Usage: check-recorder.mjs [--root dir] [--json]
// Exit 0 ready; 1 Playwright's ffmpeg is missing (prints the install command); 3 Playwright is not installed;
// 4 video is turned off in the config (nothing to check).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { evidenceSettings } from '../lib/evidence.mjs';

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

const systemFfmpeg = () => spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', shell: process.platform === 'win32' }).status === 0;

export function checkRecorder(root, { env = process.env, platform = process.platform, home = os.homedir(), system = systemFfmpeg, findCore = playwrightCore } = {}) {
  const { config } = loadConfig(root);
  const settings = evidenceSettings(config);
  if (!settings.video.enabled) return { code: 4, video: false, message: 'Video is turned off (evidence.video.enabled is false); nothing to check.' };
  const core = findCore(root);
  if (!core) return { code: 3, video: true, playwright: false, message: 'Playwright is not installed in this project, so evidence uses screenshots only. Install it only with the person\'s yes.' };
  const cache = browsersPath({ env, platform, home, coreDir: core });
  const ffmpeg = hasFfmpegBuild(cache);
  const needsSystem = ['mp4', 'gif'].includes(settings.video.format);
  const onPath = needsSystem ? system() : null;
  const notes = [];
  if (!ffmpeg) notes.push(`Playwright's ffmpeg is missing from ${cache}: videos become a strip of numbered frames. Install with \`${INSTALL}\` (once per machine and Playwright version, CI included).`);
  if (needsSystem && !onPath) notes.push(`video.format is ${settings.video.format}, which needs ffmpeg on PATH; without it videos stay webm.`);
  return { code: ffmpeg ? 0 : 1, video: true, playwright: true, browsersPath: cache, ffmpeg, format: settings.video.format, systemFfmpeg: onPath, install: ffmpeg ? null : INSTALL,
    message: notes.length ? notes.join('\n') : 'Ready to record evidence videos.' };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const r = checkRecorder(path.resolve(flags.root || process.cwd()));
  console.log(flags.json ? JSON.stringify(r) : r.message);
  process.exit(r.code);
}
