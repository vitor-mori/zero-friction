// Evidence settings and the pure parts of evidence capture: naming, pairing before/after, the note text.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { matches } from './glob.mjs';

export const EVIDENCE_DEFAULTS = {
  viewports: [],                 // empty: ui.viewports
  themes: ['light'],             // light | dark
  // How the page switches theme. media: prefers-color-scheme only. class: a class on `target` (values.<theme>, empty
  // for none). attribute: `name` on `target` set to values.<theme>. query: `param` added to the URL, {theme} filled
  // (Storybook globals: "globals=theme:{theme}"). The colour scheme is emulated in every mode.
  themeSwitch: { by: 'media', target: 'html', name: 'data-theme', values: {}, param: '' },
  imageFormat: 'png',            // png | jpeg
  jpegQuality: 80,
  fullPage: false,
  crop: 'content',               // content (the rendered component plus a margin) | viewport
  deviceScaleFactor: 1,
  beforeAfter: 'side-by-side',   // side-by-side (one image per pair) | separate
  // One video per delivery, a scene per story or page. mp4 (H.264) plays everywhere, Jira and Safari included, and
  // needs ffmpeg on PATH; without it the video stays webm. gif has no sound.
  video: { enabled: true, maxSeconds: 120, format: 'mp4', width: 1280, height: 720, paceMs: 900, highlight: true, captions: true, cards: true, sheet: true,
    // The ring round each step's target, in the project's own focus style (its design system's tokens or CSS variables).
    ring: { color: '#2563eb', width: 3, radius: 6, offset: 4, dim: 'rgba(15,23,42,.42)' } },
  // Sound is optional: a background track (none, synth or a file the project may use). Needs ffmpeg. No narration:
  // the texts on screen, each up long enough to read, carry the story.
  audio: { music: 'none', musicVolume: 0.5 },
  maxUploadMB: 10,               // larger videos are shrunk before attaching (GitHub's limit for videos on free plans)
  attachTo: 'tracker',           // tracker | pr | both | none (tracker falls back to the PR when there is no tracker)
  noteTemplate: '',              // markdown file with {{placeholders}}; empty: the built-in one
  visualChangeGlobs: ['**/*.{css,scss,sass,less,html,svg}', '**/*.stories.*', '**/*.component.ts', '**/*.{tsx,jsx,vue,svelte}'],
  mask: [],                      // CSS selectors painted over in screenshots (dates, avatars, random data)
  disableAnimations: true,
};

export function evidenceSettings(config) {
  const own = config.evidence || {};
  const s = { ...EVIDENCE_DEFAULTS, ...own, video: { ...EVIDENCE_DEFAULTS.video, ...(own.video || {}), ring: { ...EVIDENCE_DEFAULTS.video.ring, ...((own.video || {}).ring || {}) } }, audio: { ...EVIDENCE_DEFAULTS.audio, ...(own.audio || {}) } };
  if (!['webm', 'mp4', 'gif'].includes(s.video.format)) s.video.format = 'mp4';
  if (!(Number(s.maxUploadMB) > 0)) s.maxUploadMB = EVIDENCE_DEFAULTS.maxUploadMB;
  s.audio = { music: s.audio.music || 'none', musicVolume: Number(s.audio.musicVolume) >= 0 ? Number(s.audio.musicVolume) : 0.5 }; // narration keys from 0.11 are ignored
  if (!s.viewports?.length) s.viewports = config.ui?.viewports?.length ? config.ui.viewports : [375, 1280];
  if (!['png', 'jpeg'].includes(s.imageFormat)) s.imageFormat = 'png';
  if (!['content', 'viewport'].includes(s.crop)) s.crop = 'content';
  if (!['side-by-side', 'separate'].includes(s.beforeAfter)) s.beforeAfter = 'side-by-side';
  if (!['tracker', 'pr', 'both', 'none'].includes(s.attachTo)) s.attachTo = 'tracker';
  s.themeSwitch = { ...EVIDENCE_DEFAULTS.themeSwitch, ...(own.themeSwitch || {}) };
  if (!['media', 'class', 'attribute', 'query'].includes(s.themeSwitch.by)) s.themeSwitch.by = 'media';
  s.themes = (s.themes || ['light']).filter((t) => ['light', 'dark'].includes(t));
  if (!s.themes.length) s.themes = ['light'];
  return s;
}

// The value a theme takes in the project's switch: values.<theme>, else the theme's own name (no class for light).
export function themeValue(theme, sw) {
  if (sw.values && Object.prototype.hasOwnProperty.call(sw.values, theme)) return String(sw.values[theme] ?? '');
  return sw.by === 'class' && theme === 'light' ? '' : theme;
}

// The URL to open for a theme: with by "query", the param added ({theme} replaced by its value).
export function themeUrl(url, theme, sw) {
  if (sw.by !== 'query' || !sw.param) return url;
  const add = sw.param.replaceAll('{theme}', encodeURIComponent(themeValue(theme, sw)));
  const [main, hash] = url.split('#');
  return `${main}${main.includes('?') ? '&' : '?'}${add}${hash !== undefined ? `#${hash}` : ''}`;
}

// Applies a class or attribute theme in the page, after load. Every other theme value is taken off first, so a page
// that starts dark still turns light.
export async function applyTheme(page, theme, sw) {
  if (!['class', 'attribute'].includes(sw.by)) return;
  const all = [...new Set(['light', 'dark', ...Object.keys(sw.values || {})].map((t) => themeValue(t, sw)).filter(Boolean))];
  await page.evaluate(({ by, target, name, value, all }) => {
    for (const el of document.querySelectorAll(target || 'html')) {
      if (by === 'class') { for (const c of all) el.classList.remove(...c.split(/\s+/)); if (value) el.classList.add(...value.split(/\s+/)); }
      else if (value) el.setAttribute(name, value); else el.removeAttribute(name);
    }
  }, { by: sw.by, target: sw.target, name: sw.name, value: themeValue(theme, sw), all });
  await page.waitForTimeout(150);
}

// True when two files hold the same bytes (two shots that cannot differ to a reviewer).
export function sameBytes(a, b) {
  try { return fs.readFileSync(a).equals(fs.readFileSync(b)); } catch { return false; }
}

export const slug = (s) => String(s || 'page').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '') || 'page';

// One file per label × target × viewport × theme, so before and after pair one to one.
export function shotName(label, target, width, theme, format) {
  return `${label}--${slug(target)}--${width}--${theme}.${format === 'jpeg' ? 'jpg' : format}`;
}

export function parseShot(file) {
  const m = path.basename(file).match(/^(before|after)--(.+)--(\d+)--(light|dark)\.(png|jpg)$/);
  return m ? { label: m[1], target: m[2], width: Number(m[3]), theme: m[4], ext: m[5] } : null;
}

export function pairShots(files) {
  const by = new Map();
  for (const f of files) {
    const p = parseShot(f);
    if (!p) continue;
    const key = `${p.target}--${p.width}--${p.theme}`;
    if (!by.has(key)) by.set(key, { key, ...p, before: null, after: null });
    by.get(key)[p.label] = f;
  }
  return [...by.values()].sort((a, b) => a.key.localeCompare(b.key));
}

// Files changed that count as a visual change.
export function visualFiles(files, settings) {
  return files.filter((f) => settings.visualChangeGlobs.some((g) => matches(g, f)));
}

// A visual change confined to one component's look: every visual file is a style or template file, all in one folder
// (a max-width on a tree, a colour in one component's scss, a class in its template). One screenshot is its evidence
// (before and after when the base is already served); no manual test list, no video and no servers unless the person
// asks (principles 3 and 4, dev/PRINCIPLES.md). A change with a script, a story or files in two folders is not.
const STYLE_OR_TEMPLATE = /\.(css|scss|sass|less|html)$/i;
export function confinedVisual(files, settings) {
  const v = visualFiles(files, settings);
  if (!v.length || !v.every((f) => STYLE_OR_TEMPLATE.test(f))) return false;
  return new Set(v.map((f) => path.posix.dirname(String(f).replace(/\\/g, '/')))).size === 1;
}

const LABELS = {
  pt: { before: 'Antes', after: 'Depois', title: 'Evidências', video: 'Vídeo', flow: 'Fluxo passo a passo', sheet: 'Folha de contato', outro: 'Também nesta entrega', theme: { light: 'claro', dark: 'escuro' }, step: { start: 'início', click: 'clique em', fill: 'preenche', press: 'tecla', hover: 'passa o mouse em', check: 'marca', select: 'escolhe' } },
  es: { before: 'Antes', after: 'Después', title: 'Evidencias', video: 'Video', flow: 'Flujo paso a paso', sheet: 'Hoja de contactos', outro: 'También en esta entrega', theme: { light: 'claro', dark: 'oscuro' }, step: { start: 'inicio', click: 'clic en', fill: 'completa', press: 'tecla', hover: 'pasa el mouse sobre', check: 'marca', select: 'elige' } },
  en: { before: 'Before', after: 'After', title: 'Evidence', video: 'Video', flow: 'Step-by-step flow', sheet: 'Contact sheet', outro: 'Also in this delivery', theme: { light: 'light', dark: 'dark' }, step: { start: 'start', click: 'click', fill: 'fill', press: 'press', hover: 'hover', check: 'check', select: 'choose' } },
};
export const labelsFor = (lang) => LABELS[String(lang || 'en').slice(0, 2).toLowerCase()] || LABELS.en;

export const DEFAULT_NOTE = `## {{title}}: {{id}}

{{summary}}

{{items}}
`;

// The text that goes to the tracker issue or the PR: one line per file, with its note, in the specs language.
export function buildNote({ id, summary = '', entries = [], lang, template }) {
  const L = labelsFor(lang);
  const items = entries.map((e) => {
    const base = path.basename(e.file);
    const p = parseShot(e.pair ? base.replace(/^pair--/, 'after--') : base);
    const flow = base.match(/^(?:flow|video|sheet)--(.+)\.\w+$/)?.[1];
    const what = flow && !p ? flow : p ? `${p.target} · ${p.width}px · ${L.theme[p.theme]}` : path.basename(e.file);
    const kind = /\.(webm|mp4|gif|mov)$/i.test(e.file) ? `${L.video}: ` : /^sheet--/.test(base) ? `${L.sheet}: ` : /^flow--/.test(base) ? `${L.flow}: ` : e.pair ? `${L.before} | ${L.after}: ` : p ? `${p.label === 'before' ? L.before : L.after}: ` : '';
    const note = e.note && !kind.startsWith(e.note) && e.note !== `${L.before} | ${L.after}` ? ` — ${e.note}` : '';
    return `- ${kind}${what}${note} (\`${path.basename(e.file)}\`)`;
  }).join('\n');
  return (template || DEFAULT_NOTE).replaceAll('{{title}}', L.title).replaceAll('{{id}}', id).replaceAll('{{summary}}', summary).replaceAll('{{items}}', items).replace(/\n{3,}/g, '\n\n');
}

// index.md lines written by collect.mjs: "![file](file) — note" or "[file](file) — note".
export function readIndex(dir) {
  const f = path.join(dir, 'index.md');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').map((l) => l.match(/^!?\[([^\]]+)\]\(([^)]+)\)(?:\s+—\s+(.*))?$/)).filter(Boolean)
    .map((m) => ({ file: m[2], note: (m[3] || '').trim(), pair: /^pair--/.test(m[2]) }));
}

export async function loadPlaywright(root) {
  try { return createRequire(path.join(root, 'package.json'))('playwright'); } catch {}
  try { return await import('playwright'); } catch { return null; }
}

export const NO_ANIMATIONS_CSS = '*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important;transition-delay:0s!important;caret-color:transparent!important}';

// The Chromium builds in Playwright's browsers cache, newest revision first: chromium_headless_shell-<rev> and
// chromium-<rev>, each its executable (found within a few folders, as the layout differs by platform and release).
const EXECUTABLES = new Set(['headless_shell', 'chrome-headless-shell', 'chrome', 'Chromium', 'headless_shell.exe', 'chrome-headless-shell.exe', 'chrome.exe']);
export function cachedChromiums(cache) {
  let dirs = [];
  try { dirs = fs.readdirSync(cache, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => ({ name: e.name, rev: Number(e.name.match(/^chromium(?:_headless_shell)?-(\d+)$/)?.[1]) })).filter((d) => d.rev); } catch { return []; }
  const find = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    const hit = entries.find((e) => e.isFile() && EXECUTABLES.has(e.name));
    if (hit) return path.join(dir, hit.name);
    for (const e of depth ? entries.filter((x) => x.isDirectory()) : []) { const f = find(path.join(dir, e.name), depth - 1); if (f) return f; }
    return null;
  };
  return dirs.sort((a, b) => b.rev - a.rev).map((d) => find(path.join(cache, d.name), 4)).filter(Boolean);
}

// Launches Chromium: Playwright's own build first, then the installed Chrome or Edge, so no download is needed, then
// any other build in Playwright's cache (another Playwright version's: WSL had revision 1248 where 1260 was wanted).
// Returns null when none starts (callers exit 3 and say how to see the page by hand).
export async function launchBrowser(pw, { cache } = {}) {
  for (const opts of [{}, { channel: 'chrome' }, { channel: 'msedge' }]) {
    try { return await pw.chromium.launch(opts); } catch { /* try the next one */ }
  }
  const dir = cache ?? (await import('../evidence/check-recorder.mjs')).browsersPath();
  for (const executablePath of dir ? cachedChromiums(dir) : []) {
    try { return await pw.chromium.launch({ executablePath }); } catch { /* try the next one */ }
  }
  return null;
}

// The area the rendered content takes (Storybook's root, else everything in body), plus a margin, so a small
// component is not lost in an empty viewport. Null when nothing is visible (callers fall back to the viewport).
export async function contentClip(page, margin = 16) {
  return page.evaluate((m) => {
    const root = document.querySelector('#storybook-root, #root') || document.body;
    let r = null;
    const full = root.getBoundingClientRect().width * 0.95;
    const all = [];
    const walk = (n) => { for (const el of n.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) walk(el.shadowRoot); } };
    walk(root);
    for (const el of all) {
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height || getComputedStyle(el).visibility === 'hidden') continue;
      if (b.width >= full && (el.children.length || el.shadowRoot)) continue;
      r = r ? { l: Math.min(r.l, b.left), t: Math.min(r.t, b.top), r: Math.max(r.r, b.right), b: Math.max(r.b, b.bottom) } : { l: b.left, t: b.top, r: b.right, b: b.bottom };
    }
    if (!r) return null;
    const x = Math.max(0, r.l - m); const y = Math.max(0, r.t - m + scrollY);
    return { x, y, width: Math.min(document.documentElement.scrollWidth, r.r + m) - x, height: r.b - r.t + 2 * m };
  }, margin);
}
