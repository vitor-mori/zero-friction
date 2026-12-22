// The pure parts of an evidence video: the script (scenes and steps taken from a story's play function or an
// e2e test), how each step reads to a person, the overlay drawn on the page (scene card, highlighted target,
// caption), the narration plan, and the ffmpeg arguments that join clips, add sound and convert the result.
// Nothing here starts a browser or a process, so it is tested without Playwright or ffmpeg.
import path from 'node:path';

export const STEP_KINDS = ['click', 'fill', 'press', 'hover', 'check', 'select', 'waitFor', 'wait'];
const EXTRA_KEYS = ['label', 'say'];

const actionOf = (s) => Object.keys(s || {}).filter((k) => !EXTRA_KEYS.includes(k));

// Room under the content for the caption, in CSS px, so the caption never covers the component.
export const CAPTION_BAND = 64;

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
    if (k.length !== 1 || !STEP_KINDS.includes(k[0])) return `${where}step ${i + 1}: use one of ${STEP_KINDS.join(', ')} (plus optional label and say)`;
    if (['fill', 'select'].includes(k[0]) && !(Array.isArray(s[k[0]]) && s[k[0]].length === 2)) return `${where}step ${i + 1}: ${k[0]} takes ["<selector>", "<value>"]`;
  }
  return null;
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
    scenes.push({ title: sc.title ? String(sc.title) : '', description: sc.description ? String(sc.description) : '', say: sc.say ? String(sc.say) : '',
      ...target, theme: sc.theme || '', viewport: Number(sc.viewport) || 0, steps: sc.steps });
  }
  const outro = Array.isArray(raw.outro) ? raw.outro.map(String).filter(Boolean) : [];
  return { script: { title: raw.title ? String(raw.title) : (name || ''), scenes, outro } };
}

// What the narrator says for a step or a scene card, when narration is on: its own "say", else its label.
export const sayFor = (step, L) => step.say || stepLabel(step, L);
export const sayForScene = (scene) => scene.say || [scene.title, scene.description].filter(Boolean).join('. ');

// How long a step stays on screen: the pace, or the narration plus a short gap when that is longer.
export function beatFor(paceMs, narrationSeconds = 0) {
  return Math.max(paceMs, Math.round(narrationSeconds * 1000) + 250);
}

// Seconds a scene card stays up: enough to read it, between 1.5 and 4 s.
export function cardMs(title = '', description = '', narrationSeconds = 0) {
  const words = `${title} ${description}`.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1500, Math.min(4000, 900 + words * 260), Math.round(narrationSeconds * 1000) + 300);
}

// The overlay layer, injected into the page: a scene card, a ring around the target with the rest dimmed, and
// a caption at the bottom. It sits in a shadow root with pointer-events: none, so it never takes a click and
// the page's own styles never reach it. Shows in the video and in the contact sheet.
export function overlayScript() {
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
    + '.ring{position:fixed;border:3px solid #2563eb;border-radius:6px;box-shadow:0 0 0 9999px rgba(15,23,42,.42);transition:none;display:none}'
    + '.cap{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);max-width:88vw;background:rgba(15,23,42,.88);color:#fff;font:600 17px/1.35 system-ui,sans-serif;padding:8px 14px;border-radius:8px;display:none;text-align:center}'
    + '.card{position:fixed;inset:0;background:rgba(15,23,42,.94);color:#fff;display:none;flex-direction:column;align-items:center;justify-content:center;gap:10px;font-family:system-ui,sans-serif;text-align:center;padding:24px}'
    + '.card h1{margin:0;font-size:30px;font-weight:700}.card p{margin:0;font-size:18px;opacity:.85;max-width:70ch}.card ul{margin:6px 0 0;padding:0;list-style:none;font-size:18px;line-height:1.6}'
    + '</style><div class="ring"></div><div class="cap"></div><div class="card"></div>';
  const ring = root.querySelector('.ring'), cap = root.querySelector('.cap'), card = root.querySelector('.card');
  const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  window.__zfEvidence = {
    ring(r) { if (!r) { ring.style.display = 'none'; return; } const p = 4; Object.assign(ring.style, { display: 'block', left: (r.x - p) + 'px', top: (r.y - p) + 'px', width: (r.width + 2 * p) + 'px', height: (r.height + 2 * p) + 'px' }); },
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

// Narration clips placed on the joined video's timeline: { file, at } with "at" in ms.
// events: [{ clip, at, file }] where at is ms from the start of that clip; clipMs: duration of each clip in ms.
export function placeNarration(events, clipMs) {
  const offsets = [];
  let acc = 0;
  for (const d of clipMs) { offsets.push(acc); acc += d; }
  return events.filter((e) => e.file).map((e) => ({ file: e.file, at: Math.max(0, Math.round((offsets[e.clip] || 0) + e.at)) }));
}

// ffmpeg: join clips into one video of a fixed size, each scaled to fit and centred on a neutral background.
// A clip is a path or { file, startMs }: startMs cuts the blank moment before the page had loaded.
export function concatArgs(clips, out, { width = 1280, height = 720, fps = 25 } = {}) {
  const args = ['-y'];
  for (const c of clips) {
    const file = typeof c === 'string' ? c : c.file;
    const start = typeof c === 'string' ? 0 : Number(c.startMs) || 0;
    if (start > 0) args.push('-ss', (start / 1000).toFixed(3));
    args.push('-i', file);
  }
  const parts = clips.map((_, i) => `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0xf1f5f9,setsar=1,fps=${fps},format=yuv420p[v${i}]`);
  const joined = clips.map((_, i) => `[v${i}]`).join('');
  args.push('-filter_complex', `${parts.join(';')};${joined}concat=n=${clips.length}:v=1:a=0[v]`, '-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', out);
  return args;
}

// ffmpeg: a soft generated background track (a slow chord with a gentle swell), so "music: synth" needs no file
// and carries no licence question.
export function synthMusicArgs(seconds, out) {
  const s = Math.max(1, Math.ceil(seconds));
  const expr = '0.05*(sin(2*PI*220*t)+0.8*sin(2*PI*277.18*t)+0.7*sin(2*PI*329.63*t)+0.4*sin(2*PI*440*t))*(0.75+0.25*sin(2*PI*0.08*t))';
  return ['-y', '-f', 'lavfi', '-i', `aevalsrc=${expr}:s=44100:d=${s}`, '-af', `lowpass=f=1800,afade=t=in:d=1.5,afade=t=out:st=${Math.max(0, s - 2)}:d=2`, '-c:a', 'pcm_s16le', out];
}

// ffmpeg: put sound on the video. Narration clips at their times; music (looped) under them, lowered while
// someone speaks, faded in and out. The video stream is re-encoded only when the container needs it.
export function mixArgs({ video, out, seconds, narration = [], music = '', musicVolume = 0.12, format = 'mp4' }) {
  const args = ['-y', '-i', video];
  narration.forEach((n) => args.push('-i', n.file));
  if (music) args.push('-stream_loop', '-1', '-i', music);
  const f = [];
  const s = Math.max(1, seconds);
  if (narration.length) {
    narration.forEach((n, i) => f.push(`[${i + 1}:a]aresample=44100,aformat=channel_layouts=stereo,adelay=${n.at}|${n.at}[n${i}]`));
    f.push(`${narration.map((_, i) => `[n${i}]`).join('')}amix=inputs=${narration.length}:normalize=0:dropout_transition=0,apad[voice]`);
  }
  if (music) {
    const mi = narration.length + 1;
    f.push(`[${mi}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${musicVolume},afade=t=in:d=1,afade=t=out:st=${Math.max(0, s - 1.5).toFixed(2)}:d=1.5[bed]`);
  }
  if (narration.length && music) {
    f.push('[voice]asplit=2[v1][v2]', '[bed][v1]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=300[duck]', '[duck][v2]amix=inputs=2:normalize=0[a]');
  } else if (narration.length) f.push('[voice]anull[a]');
  else if (music) f.push('[bed]anull[a]');
  else return null;
  args.push('-filter_complex', f.join(';'), '-map', '0:v', '-map', '[a]', '-t', String(s));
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

// Text to speech without a cloud service: the command for this machine, or the project's own command.
// setting "auto" picks the first engine found: say (macOS), PowerShell's System.Speech (Windows), piper or
// espeak-ng / espeak (Linux). A custom command is a template with {text}, {out}, {lang} and {voice}; it runs
// without a shell, so the text is one argument and cannot break out of it.
export function ttsCommand({ setting = 'auto', platform = process.platform, has = () => false, text, out, lang = 'en', voice = '', piperModel = '' }) {
  if (setting && setting !== 'auto' && setting !== 'none') {
    const parts = splitCommand(setting);
    if (!parts.length) return null;
    const fill = (p) => p.replaceAll('{text}', text).replaceAll('{out}', out).replaceAll('{lang}', lang).replaceAll('{voice}', voice);
    return { cmd: fill(parts[0]), args: parts.slice(1).map(fill), out, engine: 'custom' };
  }
  if (setting === 'none') return null;
  if (platform === 'darwin' && has('say')) {
    const file = out.replace(/\.\w+$/, '.aiff');
    return { cmd: 'say', args: [...(voice ? ['-v', voice] : []), '-o', file, text], out: file, engine: 'say' };
  }
  if (platform === 'win32' && has('powershell')) {
    const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
    const pick = voice ? `$s.SelectVoice(${q(voice)});` : `$v=$s.GetInstalledVoices()|?{$_.VoiceInfo.Culture.Name -like ${q(`${lang.slice(0, 2)}*`)}}|select -First 1; if($v){$s.SelectVoice($v.VoiceInfo.Name)};`;
    const script = `Add-Type -AssemblyName System.Speech;$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;${pick}$s.SetOutputToWaveFile(${q(out)});$s.Speak(${q(text)});$s.Dispose()`;
    return { cmd: 'powershell', args: ['-NoProfile', '-NonInteractive', '-Command', script], out, engine: 'sapi' };
  }
  if (piperModel && has('piper')) return { cmd: 'piper', args: ['--model', piperModel, '--output_file', out], stdin: text, out, engine: 'piper' };
  for (const e of ['espeak-ng', 'espeak']) {
    if (has(e)) return { cmd: e, args: ['-v', voice || espeakVoice(lang), '-w', out, text], out, engine: e };
  }
  return null;
}

const espeakVoice = (lang) => {
  const l = String(lang || 'en').toLowerCase();
  if (l.startsWith('pt')) return l.includes('pt-pt') ? 'pt' : 'pt-br';
  return l.slice(0, 2) || 'en';
};

// Splits a command template on spaces, keeping quoted parts together.
export function splitCommand(s) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(String(s)))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

// The files a tracker or git host accepts as media (images and video) when uploading.
export const MEDIA = /\.(png|jpe?g|gif|webp|mp4|webm|mov)$/i;
export const isVideo = (f) => /\.(mp4|webm|mov|gif)$/i.test(f);
export const base = (f) => path.basename(String(f));
