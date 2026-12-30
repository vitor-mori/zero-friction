#!/usr/bin/env node
// Checks that a delivery's evidence folder holds what the config's `evidence` settings ask for, before the delivery is
// called ready: before and after of every story or page shot, at every viewport and theme; one side-by-side image per
// pair (beforeAfter: side-by-side); the note; the video and contact sheet when a video script was written; with video
// on, a video for a visual change or its reason in no-video.md. It also
// names shots that cannot show what their name says: light and dark the same image (the theme never reached the page)
// and before and after the same image (the shot does not show the change). A delivery once went out with every "dark"
// shot light, no before, no pair image, no note and no video.
// Each item is `missing` (make it before saying ready) or `check` (look at it, or say in the report why it is fine).
// Usage: check.mjs --id <delivery> [--visual] [--single] [--json]. --single: one component's look changed (one screenshot
// is enough). --visual: the change is visual (visual-changes.mjs exit 0), so
// an empty folder is missing. Exit 1 when an item is missing.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, evidenceDir } from '../lib/config.mjs';
import { evidenceSettings, parseShot, shotName, sameBytes } from '../lib/evidence.mjs';

const VIDEO = /^(video|flow)--.+\.(mp4|webm|gif|mov|png)$/i;

// single: the change is one component's look (lib/evidence.mjs confinedVisual): one screenshot is the evidence, with
// no viewport and theme set, pair image, note or video asked for.
export function checkEvidence(dir, settings, { visual = false, single = false } = {}) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  const items = [];
  const add = (status, what, fix) => items.push({ status, what, fix });
  const shots = files.map((f) => ({ f, p: parseShot(f) })).filter((x) => x.p);
  if (single && visual) {
    if (!shots.length && !files.some((f) => /\.(png|jpe?g|webp|gif)$/i.test(f))) add('missing', 'no screenshot of the component whose look changed', 'one shot of it after the change (shoot.mjs --id <delivery> --label after --story <story>), and a before only when the base is already served; no video, manual test list or servers for one component\'s look unless the person asks');
    return { dir, items, targets: [...new Set(shots.map((x) => x.p.target))].sort() };
  }
  const has = new Set(files);
  if (!shots.length) {
    if (visual && !files.some((f) => VIDEO.test(f))) add('missing', 'no screenshots for a visual change', 'shoot.mjs --label before and --label after for each story or page the change touches');
    noVideo(dir, files, settings, visual, add);
    return { dir, items, targets: [] };
  }
  const ext = settings.imageFormat;
  const targets = [...new Set(shots.map((x) => x.p.target))].sort();
  const anyBefore = shots.some((x) => x.p.label === 'before');
  for (const t of targets) {
    const own = shots.filter((x) => x.p.target === t);
    const e = own[0].p.ext === 'jpg' ? 'jpeg' : own[0].p.ext || ext;
    const want = (label) => settings.viewports.flatMap((w) => settings.themes.map((th) => ({ w, th, name: shotName(label, t, w, th, e) })));
    const before = own.some((x) => x.p.label === 'before');
    for (const label of ['before', 'after']) {
      if (label === 'before' && !before) {
        if (anyBefore) add('check', `${t}: no before shots`, 'a new story has none; otherwise shoot.mjs --label before from the base branch');
        else add('missing', `${t}: no before shots (no story has any)`, 'shoot.mjs --label before --base <the base branch story server> for each story, so each after has its before');
        continue;
      }
      const gaps = want(label).filter((x) => !has.has(x.name));
      if (gaps.length) add('missing', `${t}: ${label} missing at ${gaps.map((x) => `${x.w} ${x.th}`).join(', ')}`, `shoot.mjs --label ${label} for ${t}: every viewport and theme in the settings`);
    }
    if (settings.beforeAfter === 'side-by-side' && before) {
      const unpaired = want('after').filter((x) => has.has(x.name) && has.has(x.name.replace(/^after--/, 'before--')) && !has.has(x.name.replace(/^after--/, 'pair--')));
      if (unpaired.length) add('missing', `${t}: ${unpaired.length} before/after pair(s) not composed`, 'compose.mjs --id <delivery>');
    }
  }
  // Shots that cannot show what their name says.
  const themed = shots.filter((x) => x.p.theme === 'light' && has.has(x.f.replace(/--light\.(\w+)$/, '--dark.$1')));
  const sameTheme = themed.filter((x) => sameBytes(path.join(dir, x.f), path.join(dir, x.f.replace(/--light\.(\w+)$/, '--dark.$1'))));
  if (sameTheme.length && sameTheme.length === themed.length) add('missing', `light and dark are the same image in all ${themed.length} shot(s)`, 'the theme never reached the page: set evidence.themeSwitch to how the project switches it (a class, an attribute, a story global) and shoot again');
  else if (sameTheme.length) add('check', `light and dark are the same image: ${sameTheme.slice(0, 4).map((x) => x.f).join(', ')}${sameTheme.length > 4 ? ', …' : ''}`, 'say in the note that these look the same in both themes, or fix the theme switch');
  const sameChange = shots.filter((x) => x.p.label === 'after' && has.has(x.f.replace(/^after--/, 'before--')) && sameBytes(path.join(dir, x.f), path.join(dir, x.f.replace(/^after--/, 'before--'))));
  if (sameChange.length) add('check', `before and after are the same image: ${sameChange.slice(0, 4).map((x) => x.f).join(', ')}${sameChange.length > 4 ? ', …' : ''}`, 'open each one: it should show the change its name says; shoot the state that shows it (a story, an args value, the opened panel) or leave the pair out');
  if (!has.has('note.md')) add('missing', 'no note', 'note.mjs --id <delivery> --summary "<what changed and where to look>"');
  if (has.has('script.json') && settings.video.enabled) {
    const videos = files.filter((f) => VIDEO.test(f));
    if (!videos.length) add('missing', 'a video script was written but there is no video', 'record.mjs --id <delivery> --script <evidence folder>/script.json');
    else if (settings.video.sheet && /^video--/.test(videos.join(' ')) && !files.some((f) => /^sheet--/.test(f))) add('check', 'video without a contact sheet', 'record it again with video.sheet on and read the sheet');
  }
  noVideo(dir, files, settings, visual, add);
  return { dir, items, targets };
}

// With evidence.video.enabled, a visual change has its video, or the reason it has none in no-video.md (only a look
// changed, no flow). A session once wrote "no video" with no reason while the config asked for one, and nothing
// said it was missing, because the check looked for a video only once a script was written.
function noVideo(dir, files, settings, visual, add) {
  if (!visual || !settings.video.enabled || files.includes('script.json') || files.some((f) => VIDEO.test(f))) return;
  let reason = '';
  try { reason = fs.readFileSync(path.join(dir, 'no-video.md'), 'utf8').trim(); } catch {}
  if (!reason) add('missing', 'no video, and no no-video.md saying why', 'write script.json from the play function or e2e steps and run record.mjs --id <delivery> --script <evidence folder>/script.json for the flow that changed; when no flow changed (only a look), write that reason in <evidence folder>/no-video.md and give it in the report');
}

export function describeEvidence(r) {
  if (!r.items.length) return `Evidence complete (${r.targets.length} stor${r.targets.length === 1 ? 'y' : 'ies'} or pages).`;
  return r.items.map((i) => `${i.status.padEnd(7)} ${i.what} → ${i.fix}`).join('\n');
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json', 'visual', 'single']);
  if (typeof flags.id !== 'string') { console.error('Usage: check.mjs --id <delivery> [--visual] [--single] [--json]'); process.exit(2); }
  const { root, config } = loadConfig();
  const dir = evidenceDir(root, config, flags.id);
  const r = checkEvidence(dir, evidenceSettings(config), { visual: !!flags.visual, single: !!flags.single });
  const out = { ...r, dir: path.relative(root, dir).split(path.sep).join('/') };
  console.log(flags.json ? JSON.stringify(out, null, 2) : describeEvidence(out));
  process.exit(r.items.some((i) => i.status === 'missing') ? 1 : 0);
}
