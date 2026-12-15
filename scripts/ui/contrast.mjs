#!/usr/bin/env node
// WCAG 2.x contrast ratio between colors, so a contrast decision rests on a number and not on a look at a screenshot.
// Usage:
//   contrast.mjs <foreground> <background> [--level AA|AAA] [--size normal|large|ui] [--json]
//   contrast.mjs --pairs pairs.json [--css a.css,b.scss] [--level AA|AAA] [--json]
// Colors: #rgb, #rgba, #rrggbb, #rrggbbaa, rgb()/rgba(), hsl()/hsla() (comma or space syntax), basic named colors,
// and with --css, var(--name) or --name read from CSS custom properties in those files (followed through var() chains).
// pairs.json: [{ "name": "button text", "fg": "#fff", "bg": "var(--primary)", "size": "normal" }]
// size: normal text 4.5:1 (AAA 7:1), large text (24px, or 18.66px bold) 3:1 (AAA 4.5:1), ui (icons, borders, focus rings) 3:1.
// Exit codes: 0 every pair passes, 1 a pair fails, 2 bad input (a color that cannot be read).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, list, isMain } from '../lib/args.mjs';

const NAMED = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00',
  gray: '#808080', grey: '#808080', silver: '#c0c0c0', maroon: '#800000', purple: '#800080', fuchsia: '#ff00ff',
  lime: '#00ff00', olive: '#808000', navy: '#000080', teal: '#008080', aqua: '#00ffff', orange: '#ffa500',
  transparent: '#00000000',
};

const THRESHOLDS = { AA: { normal: 4.5, large: 3, ui: 3 }, AAA: { normal: 7, large: 4.5, ui: 3 } };

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function channel(v) {
  const s = String(v).trim();
  return s.endsWith('%') ? clamp(parseFloat(s) * 2.55, 0, 255) : clamp(parseFloat(s), 0, 255);
}
function alphaOf(v) {
  if (v === undefined) return 1;
  const s = String(v).trim();
  return clamp(s.endsWith('%') ? parseFloat(s) / 100 : parseFloat(s), 0, 1);
}
function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360; s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}
const args = (inner) => inner.replace(/\s*\/\s*/, ',').split(/\s*,\s*|\s+/).filter(Boolean);

// Returns { r, g, b, a } with r/g/b in 0..255 and a in 0..1, or null when the text is not a color.
export function parseColor(text) {
  const s = String(text || '').trim().toLowerCase();
  if (NAMED[s]) return parseColor(NAMED[s]);
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const n = (i) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
  }
  m = s.match(/^rgba?\((.*)\)$/);
  if (m) {
    const p = args(m[1]);
    if (p.length < 3 || p.slice(0, 3).some((x) => Number.isNaN(parseFloat(x)))) return null;
    return { r: channel(p[0]), g: channel(p[1]), b: channel(p[2]), a: alphaOf(p[3]) };
  }
  m = s.match(/^hsla?\((.*)\)$/);
  if (m) {
    const p = args(m[1]);
    if (p.length < 3 || p.slice(0, 3).some((x) => Number.isNaN(parseFloat(x)))) return null;
    const [r, g, b] = hslToRgb(parseFloat(p[0]), parseFloat(p[1]), parseFloat(p[2]));
    return { r, g, b, a: alphaOf(p[3]) };
  }
  return null;
}

// A translucent color painted over an opaque one.
export function composite(top, under) {
  const a = top.a;
  return { r: top.r * a + under.r * (1 - a), g: top.g * a + under.g * (1 - a), b: top.b * a + under.b * (1 - a), a: 1 };
}

export function luminance({ r, g, b }) {
  const lin = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function ratio(fg, bg) {
  const warnings = [];
  let back = bg;
  if (back.a < 1) { warnings.push('background is translucent: measured over white; pass the color underneath it for an exact number'); back = composite(back, { r: 255, g: 255, b: 255, a: 1 }); }
  const front = fg.a < 1 ? composite(fg, back) : fg;
  const [l1, l2] = [luminance(front), luminance(back)].sort((x, y) => y - x);
  return { ratio: Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100, warnings };
}

// CSS custom properties from the given files: { name: value } (later files win).
export function readCustomProperties(files) {
  const vars = {};
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of text.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)[;}]/g)) vars[m[1]] = m[2].trim();
  }
  return vars;
}

export function resolveColor(text, vars = {}, seen = new Set()) {
  let s = String(text || '').trim();
  const ref = s.match(/^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/) || s.match(/^(--[\w-]+)$/);
  if (ref) {
    const [, name, fallback] = ref;
    if (seen.has(name)) return null;
    seen.add(name);
    if (vars[name] !== undefined) return resolveColor(vars[name], vars, seen);
    return fallback ? resolveColor(fallback, vars, seen) : null;
  }
  return parseColor(s);
}

export function checkPair(pair, { vars = {}, level = 'AA' } = {}) {
  const size = pair.size || 'normal';
  const need = THRESHOLDS[level]?.[size];
  if (!need) return { ...pair, error: `unknown size "${size}" or level "${level}"` };
  const fg = resolveColor(pair.fg, vars); const bg = resolveColor(pair.bg, vars);
  if (!fg || !bg) return { ...pair, error: `cannot read ${!fg ? `foreground "${pair.fg}"` : `background "${pair.bg}"`}` };
  const r = ratio(fg, bg);
  return { name: pair.name || `${pair.fg} on ${pair.bg}`, fg: pair.fg, bg: pair.bg, size, level, ratio: r.ratio, needed: need, pass: r.ratio >= need, warnings: r.warnings };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const level = String(flags.level || 'AA').toUpperCase();
  let pairs;
  if (flags.pairs) pairs = JSON.parse(fs.readFileSync(path.resolve(flags.pairs), 'utf8'));
  else if (_.length >= 2) pairs = [{ fg: _[0], bg: _[1], size: flags.size || 'normal' }];
  else { console.error('Usage: contrast.mjs <fg> <bg> [--size normal|large|ui] [--level AA|AAA] | --pairs file.json [--css a.css,b.css] [--json]'); process.exit(2); }
  const vars = flags.css ? readCustomProperties(list(flags.css).map((f) => path.resolve(f))) : {};
  const results = pairs.map((p) => checkPair(p, { vars, level }));
  const bad = results.filter((r) => r.error);
  const failed = results.filter((r) => !r.error && !r.pass);
  if (flags.json) console.log(JSON.stringify({ level, results }, null, 2));
  else for (const r of results) {
    if (r.error) console.log(`?    ${r.name || `${r.fg} on ${r.bg}`}: ${r.error}`);
    else console.log(`${r.pass ? 'pass' : 'FAIL'} ${r.name}: ${r.ratio}:1 (needs ${r.needed}:1 for ${r.size} at ${r.level})${r.warnings.length ? ` [${r.warnings.join('; ')}]` : ''}`);
  }
  process.exit(bad.length ? 2 : failed.length ? 1 : 0);
}
