// The pure parts of an evidence video: the script (scenes and steps taken from a story's play function or an
// e2e test), how each step reads to a person, how long a text stays up to be read, the ring drawn on the page,
// the caption and card images laid over the joined video at fixed places, and the ffmpeg arguments that join
// clips, lay the texts over them, add music and convert the result. No narration: texts carry the story.
// Nothing here starts a browser or a process, so it is tested without Playwright or ffmpeg.
import path from 'node:path';

export const STEP_KINDS = ['click', 'fill', 'press', 'hover', 'check', 'select', 'waitFor', 'wait'];
const EXTRA_KEYS = ['label', 'say']; // say: narration text from 0.11 scripts, accepted and ignored

const actionOf = (s) => Object.keys(s || {}).filter((k) => !EXTRA_KEYS.includes(k));

// Room under the content for the in-page caption (used only when ffmpeg is missing and the caption cannot be laid
// over the video), in CSS px, so it never covers the component.
export const CAPTION_BAND = 64;
// The caption band of the joined video, in px of the final frame.
export const VIDEO_BAND = 96;

// Reads a media file's duration (seconds) from ffmpeg's own output, so ffprobe is not needed.
export function parseDuration(text) {
  const m = String(text || '').match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

// A step as a person reads it: 'clique em "Aumentar"' rather than the selector. An explicit label wins.
export function stepLabel(s, L) {
  if (s?.label) return String(s.label);
  const k = actionOf(s)[0];
  const v = s[k];
  const sel = Array.isArray(v) ? v[0] : String(v);
  const name = sel.match(/aria-label=["']?([^"'\]]+)/)?.[1] || sel.match(/has-text\(["']([^"']+)/)?.[1] || sel.match(/text=["']?([^"']+)/)?.[1]
    || sel.match(/getByRole\([^)]*name:\s*["']([^"']+)/)?.[1];
  if (k === 'press') return `${L.step.press} ${v}`;
  const what = name ? `"${name}"` : sel;
  if (k === 'fill') return `${L.step.fill} ${what}: "${v[1] ?? ''}"`;
  if (k === 'select') return `${L.step.select || L.step.fill} ${what}: "${v[1] ?? ''}"`;
  return `${L.step[k] || k} ${what}`;
}

export function validateSteps(steps, where = '') {
  if (!Array.isArray(steps) || !steps.length) return `${where}steps must be a non-empty list`;
  for (const [i, s] of steps.entries()) {
    const k = actionOf(s);
    if (k.length !== 1 || !STEP_KINDS.includes(k[0])) return `${where}step ${i + 1}: use one of ${STEP_KINDS.join(', ')} (plus an optional label)`;
    if (['fill', 'select'].includes(k[0]) && !(Array.isArray(s[k[0]]) && s[k[0]].length === 2)) return `${where}step ${i + 1}: ${k[0]} takes ["<selector>", "<value>"]`;
  }
  return null;
}

// A scene's answers for the requests its page makes, so a flow that talks to a server (a model's streamed reply, an
// API that needs a key) records without one: [{ url, method?, status?, contentType?, headers?, body? | files? }].
// url is a Playwright glob (**/models/**); files are read from the script's folder and served one per request in
// order, the last one again after that. Two sessions on one project wrote a recorder of their own for this, since the
// e2e suite simulated the model with page.route and record.mjs could not.
export function validateMocks(mocks, where = '') {
  if (mocks === undefined) return null;
  if (!Array.isArray(mocks)) return `${where}mocks is a list of { "url", "body" or "files" }`;
  for (const [i, m] of mocks.entries()) {
    const at = `${where}mock ${i + 1}: `;
    if (!m || typeof m.url !== 'string' || !m.url) return `${at}needs "url" (a glob such as **/api/chat/**)`;
    if (m.body === undefined && !(Array.isArray(m.files) && m.files.length && m.files.every((f) => typeof f === 'string' && f))) return `${at}needs "body" (text or JSON) or "files" (paths next to the script)`;
    if (m.status !== undefined && !(Number.isInteger(Number(m.status)) && Number(m.status) >= 100 && Number(m.status) < 600)) return `${at}status is an HTTP status`;
    if (m.files?.some((f) => /(^|[\\/])\.\.([\\/]|$)/.test(f) || /^([a-z]:)?[\\/]/i.test(f))) return `${at}files are paths inside the script's folder`;
  }
  return null;
}

// The answer to the n-th request (0-based) a mock caught: { status, contentType, headers, body }. bodies: the text of
// its files, or [its body]. Any origin may read it (the page and the server it mocks are on different ports).
export const MOCK_CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
export function mockAnswer(mock, bodies, n) {
  const body = bodies[Math.min(n, bodies.length - 1)];
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const contentType = mock.contentType || (typeof body === 'string' ? (/^\s*(event|data):/m.test(text) ? 'text/event-stream' : 'text/plain') : 'application/json');
  return { status: Number(mock.status) || 200, contentType, headers: { ...MOCK_CORS, ...(mock.headers || {}) }, body: text };
}

// A script is either the older list of steps (one scene on the target given on the command line) or
// { title, scenes: [{ title, description, say, story | url, theme, viewport, steps }], outro: ["..."] }.
// Returns { script, error }.
export function normalizeScript(input, { story, url, name } = {}) {
  const raw = Array.isArray(input) ? { scenes: [{ steps: input }] } : (input || {});
  if (!Array.isArray(raw.scenes) || !raw.scenes.length) return { error: 'a script needs "scenes": [{ "title", "story" or "url", "steps" }]' };
  const scenes = [];
  for (const [i, sc] of raw.scenes.entries()) {
    const where = raw.scenes.length > 1 ? `scene ${i + 1}: ` : '';
    const bad = validateSteps(sc?.steps, where);
    if (bad) return { error: bad };
    const target = sc.story ? { story: String(sc.story) } : sc.url ? { url: String(sc.url) } : story ? { story } : url ? { url } : null;
    if (!target) return { error: `${where}no target: give the scene "story" or "url", or pass --story / --url` };
    if (sc.theme && !['light', 'dark'].includes(sc.theme)) return { error: `${where}theme is light or dark` };
    const badMocks = validateMocks(sc.mocks, where);
    if (badMocks) return { error: badMocks };
    scenes.push({ title: sc.title ? String(sc.title) : '', description: sc.description ? String(sc.description) : '',
      ...target, theme: sc.theme || '', viewport: Number(sc.viewport) || 0, steps: sc.steps, ...(sc.mocks?.length ? { mocks: sc.mocks } : {}) });
  }
  const outro = Array.isArray(raw.outro) ? raw.outro.map(String).filter(Boolean) : [];
  const ring = raw.ring && typeof raw.ring === 'object' ? { ...raw.ring } : undefined; // this recording's ring, over evidence.video.ring
  return { script: { title: raw.title ? String(raw.title) : (name || ''), scenes, outro, ...(ring ? { ring } : {}) } };
}

// How long a text stays on screen so a person reads it: about 15 characters a second plus a moment to find it,
// between 2 and 8 seconds.
export function readMs(text = '') {
  const chars = String(text).replace(/\s+/g, ' ').trim().length;
  return Math.max(2000, Math.min(8000, 1200 + chars * 65));
}

// How long a step stays on screen: the pace, or the time to read its caption when that is longer.
export const beatFor = (paceMs, caption = '') => Math.max(paceMs, caption ? readMs(caption) : 0);

// How long a scene card (or the closing list) stays up: the time to read it, up to 9 s.
export function cardMs(title = '', description = '', items = []) {
  return Math.min(9000, readMs([title, description, ...items].filter(Boolean).join(' ')) + 600);
}

// The ring's look, from evidence.video.ring: the project's own focus style (its design system's colour, width,
// radius and offset). A colour may be a CSS variable of the page, such as var(--focus-ring): the layer sits inside
// the page, so the page's variables reach it. dim: the shade over the rest of the page, or none.
export const RING_DEFAULTS = { color: '#2563eb', width: 3, radius: 6, offset: 4, dim: 'rgba(15,23,42,.42)' };
const cssValue = (v, d) => { const t = String(v ?? '').replace(/[<>{};\\`$'"]/g, '').trim(); return t || d; };
const num = (v, d, max, min = 0) => (v !== '' && v !== null && Number.isFinite(Number(v)) && Number(v) >= min ? Math.min(Number(v), max) : d);
export function ringStyle(ring = {}) {
  const r = { ...RING_DEFAULTS, ...(ring || {}) };
  const dim = r.dim === false || r.dim === 'none' ? 'none' : cssValue(r.dim, RING_DEFAULTS.dim);
  return { color: cssValue(r.color, RING_DEFAULTS.color), width: num(r.width, 3, 12), radius: num(r.radius, 6, 64), offset: num(r.offset, 4, 24, -12), dim }; // a negative offset draws the ring inside the target, as some focus styles do
}

// The overlay layer, injected into the page: a scene card, a ring around the target with the rest dimmed, and
// a caption at the bottom. It sits in a shadow root with pointer-events: none, so it never takes a click and
// the page's own styles never reach it. Shows in the video and in the contact sheet. The ring glides from one
// target to the next and fades in and out, and its place is divided by the page's zoom: the recorder zooms the
// page to keep a small component sharp, and the zoom also scales the layer's own lengths.
export function overlayScript(ring) {
  const R = ringStyle(ring);
  const shade = R.dim === 'none' ? 'none' : `0 0 0 9999px ${R.dim}`;
  return `(() => {
  // Playwright runs init scripts before the page has a body: install once the document is there, and judge
  // by the element on the page (a navigation or a re-render can remove it), not by a variable.
  const install = () => {
  if (document.querySelector('[data-zf-evidence]')) return;
  const parent = document.body || document.documentElement;
  if (!parent) return;
  const host = document.createElement('div');
  host.setAttribute('data-zf-evidence', '');
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = '<style>'
    + '.ring{position:fixed;left:0;top:0;width:0;height:0;box-sizing:border-box;border:${R.width}px solid ${R.color};border-radius:${R.radius}px;box-shadow:${shade};opacity:0;transition:opacity .25s ease}'
    + '.ring.on{transition:left .3s ease,top .3s ease,width .3s ease,height .3s ease,opacity .25s ease}'
    + '.cap{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);max-width:88vw;background:rgba(15,23,42,.88);color:#fff;font:600 17px/1.35 system-ui,sans-serif;padding:8px 14px;border-radius:8px;display:none;text-align:center}'
    + '.card{position:fixed;inset:0;background:rgba(15,23,42,.94);color:#fff;display:none;flex-direction:column;align-items:center;justify-content:center;gap:10px;font-family:system-ui,sans-serif;text-align:center;padding:24px}'
    + '.card h1{margin:0;font-size:30px;font-weight:700}.card p{margin:0;font-size:18px;opacity:.85;max-width:70ch}.card ul{margin:6px 0 0;padding:0;list-style:none;font-size:18px;line-height:1.6}'
    + '</style><div class="ring"></div><div class="cap"></div><div class="card"></div>';
  const ring = root.querySelector('.ring'), cap = root.querySelector('.cap'), card = root.querySelector('.card');
  const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  window.__zfEvidence = {
    ring(r) {
      if (!r) { ring.style.opacity = '0'; return; }
      const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1, p = ${R.offset};
      const place = { left: (r.x / z - p) + 'px', top: (r.y / z - p) + 'px', width: (r.width / z + 2 * p) + 'px', height: (r.height / z + 2 * p) + 'px' };
      if (ring.style.opacity !== '1') { ring.classList.remove('on'); Object.assign(ring.style, place); void ring.offsetWidth; ring.classList.add('on'); ring.style.opacity = '1'; }
      else Object.assign(ring.style, place);
    },
    caption(t) { cap.textContent = t || ''; cap.style.display = t ? 'block' : 'none'; },
    card(title, text, items) { if (!title && !text && !(items || []).length) { card.style.display = 'none'; return; } card.innerHTML = (title ? '<h1>' + esc(title) + '</h1>' : '') + (text ? '<p>' + esc(text) + '</p>' : '') + ((items || []).length ? '<ul>' + items.map((i) => '<li>' + esc(i) + '</li>').join('') + '</ul>' : ''); card.style.display = 'flex'; },
    clear() { this.ring(null); this.caption(''); this.card(''); },
  };
  parent.appendChild(host);
  };
  if (document.body) install();
  else document.addEventListener('DOMContentLoaded', install, { once: true });
})();`;
}

// Texts placed on the joined video's timeline: events [{ clip, from, to, ... }] with times in ms from the start of
// that clip (after its cut lead); clipMs: duration of each clip in ms. Returns the events with absolute times.
export function placeOnTimeline(events, clipMs) {
  const offsets = [];
  let acc = 0;
  for (const d of clipMs) { offsets.push(acc); acc += d; }
  return events.filter((e) => offsets[e.clip] !== undefined).map((e) => ({ ...e, from: Math.max(0, Math.round(offsets[e.clip] + e.from)), to: Math.round(offsets[e.clip] + e.to) }));
}

// ffmpeg: join the clips into one video of a fixed size, each scene scaled to fit the stage (the frame minus the
// caption band at the bottom) and centred on a neutral background, then lay the caption and card images over it at
// fixed places, each only between its times. A clip is a path or { file, startMs, durMs }: startMs cuts the blank
// moment before the page had loaded and durMs the recorder's tail after the last step. overlays: [{ file, x, y, from, to, hold }] with times in ms; hold keeps a text to the last frame.
export function composeArgs(clips, out, { width = 1280, height = 720, band = 0, fps = 25, overlays = [], fadeMs = 300, textFadeMs = 200 } = {}) {
  const args = ['-y'];
  const sec = (ms) => (ms / 1000).toFixed(3);
  for (const c of clips) {
    const file = typeof c === 'string' ? c : c.file;
    const start = typeof c === 'string' ? 0 : Number(c.startMs) || 0;
    const dur = typeof c === 'string' ? 0 : Number(c.durMs) || 0;
    if (start > 0) args.push('-ss', sec(start));
    if (dur > 0) args.push('-t', sec(dur));
    args.push('-i', file);
  }
  // Each text is a still image looped for as long as it stays up, so it can fade in and out.
  for (const o of overlays) args.push('-loop', '1', '-framerate', String(fps), '-t', sec(Math.max(1, o.to - o.from)), '-i', o.file);
  const stage = height - band;
  // Scenes dip through the frame's background colour instead of cutting: a fade in at the start of each scene and,
  // where its length is known, a fade out at its end.
  const parts = clips.map((c, i) => {
    const dur = typeof c === 'string' ? 0 : Number(c.durMs) || 0;
    const d = dur ? Math.min(fadeMs, dur / 4) : fadeMs;
    const fades = fadeMs > 0 ? `,fade=t=in:st=0:d=${sec(d)}:color=0xf1f5f9${dur ? `,fade=t=out:st=${sec(dur - d)}:d=${sec(d)}:color=0xf1f5f9` : ''}` : '';
    return `[${i}:v]scale=${width}:${stage}:force_original_aspect_ratio=decrease,pad=${width}:${stage}:(ow-iw)/2:(oh-ih)/2:color=0xf1f5f9,setsar=1,fps=${fps},format=yuv420p${fades}[v${i}]`;
  });
  let graph = `${parts.join(';')};${clips.map((_, i) => `[v${i}]`).join('')}concat=n=${clips.length}:v=1:a=0[c]`;
  graph += band ? `;[c]pad=${width}:${height}:0:0:color=0x0f172a[s0]` : ';[c]null[s0]';
  overlays.forEach((o, k) => {
    const len = Math.max(1, o.to - o.from);
    const d = Math.min(textFadeMs, len / 4);
    // A text held to the end (hold) fades in only: fading it out would show the page under it in the last frames.
    const fade = textFadeMs > 0 ? `,fade=t=in:st=0:d=${sec(d)}:alpha=1${o.hold ? '' : `,fade=t=out:st=${sec(len - d)}:d=${sec(d)}:alpha=1`}` : '';
    graph += `;[${clips.length + k}:v]format=rgba${fade},setpts=PTS-STARTPTS+${sec(o.from)}/TB[t${k}]`;
    graph += `;[s${k}][t${k}]overlay=${o.x || 0}:${o.y || 0}:eof_action=${o.hold ? 'repeat' : 'pass'}:enable='between(t,${sec(o.from)},${sec(o.to)})'[s${k + 1}]`;
  });
  args.push('-filter_complex', graph, '-map', `[s${overlays.length}]`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', out);
  return args;
}

// The images laid over the video: a caption for the band at the bottom, and a card that fills the frame. Same font,
// size and place in every scene, so a person always knows where to read.
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export function captionHtml(text, { width = 1280, band = 96 } = {}) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}#t{box-sizing:border-box;width:${width}px;height:${band}px;padding:0 40px;display:flex;align-items:center;justify-content:center;text-align:center;background:#0f172a;color:#fff;font:600 26px/1.3 system-ui,"Segoe UI",Roboto,sans-serif}</style></head><body><div id="t">${esc(text)}</div></body></html>`;
}
export function cardHtml({ title = '', text = '', items = [] }, { width = 1280, height = 720 } = {}) {
  const list = items.length ? `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}#t{box-sizing:border-box;width:${width}px;height:${height}px;padding:60px 120px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;text-align:center;background:#0f172a;color:#fff;font-family:system-ui,"Segoe UI",Roboto,sans-serif}h1{margin:0;font-size:44px;font-weight:700}p{margin:0;font-size:28px;line-height:1.4;opacity:.9}ul{margin:8px 0 0;padding:0;list-style:none;font-size:28px;line-height:1.6}</style></head><body><div id="t">${title ? `<h1>${esc(title)}</h1>` : ''}${text ? `<p>${esc(text)}</p>` : ''}${list}</div></body></html>`;
}

// ffmpeg: a soft generated background track (a slow chord with a gentle swell), so "music: synth" needs no file
// and carries no licence question.
export function synthMusicArgs(seconds, out) {
  const s = Math.max(1, Math.ceil(seconds));
  const expr = '0.05*(sin(2*PI*220*t)+0.8*sin(2*PI*277.18*t)+0.7*sin(2*PI*329.63*t)+0.4*sin(2*PI*440*t))*(0.75+0.25*sin(2*PI*0.08*t))';
  return ['-y', '-f', 'lavfi', '-i', `aevalsrc=${expr}:s=44100:d=${s}`, '-af', `lowpass=f=1800,afade=t=in:d=1.5,afade=t=out:st=${Math.max(0, s - 2)}:d=2`, '-c:a', 'pcm_s16le', out];
}

// ffmpeg: put the background track (looped) under the video, faded in and out. The track is first brought to a
// standard loudness (-16 LUFS), so musicVolume means the same for any file: 1 is full, 0.5 (the default) about
// 6 dB under it, a background level with no voice to compete with.
export function mixArgs({ video, out, seconds, music = '', musicVolume = 0.5, format = 'mp4' }) {
  if (!music) return null;
  const s = Math.max(1, seconds);
  const args = ['-y', '-i', video, '-stream_loop', '-1', '-i', music,
    '-filter_complex', `[1:a]aresample=44100,aformat=channel_layouts=stereo,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=44100,volume=${musicVolume},afade=t=in:d=1,afade=t=out:st=${Math.max(0, s - 1.5).toFixed(2)}:d=1.5[a]`,
    '-map', '0:v', '-map', '[a]', '-t', String(s)];
  if (format === 'webm') args.push('-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '34', '-c:a', 'libopus');
  else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart');
  args.push(out);
  return args;
}

// ffmpeg: convert a silent video to the configured format.
export function convertArgs(input, out, format) {
  if (format === 'gif') return ['-y', '-i', input, '-vf', 'fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse', out];
  if (format === 'webm') return ['-y', '-i', input, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '34', out];
  return ['-y', '-i', input, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out];
}

// ffmpeg: make a video smaller for an attachment limit: lower quality and at most 720 px tall, audio kept.
export function shrinkArgs(input, out, level = 1) {
  const crf = level > 1 ? 36 : 31;
  const h = level > 1 ? 540 : 720;
  return ['-y', '-i', input, '-vf', `scale=-2:'min(${h},ih)'`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out];
}

// The files a tracker or git host accepts as media (images and video) when uploading.
export const MEDIA = /\.(png|jpe?g|gif|webp|mp4|webm|mov)$/i;
export const isVideo = (f) => /\.(mp4|webm|mov|gif)$/i.test(f);
export const base = (f) => path.basename(String(f));
