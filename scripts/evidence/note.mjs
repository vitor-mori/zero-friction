#!/usr/bin/env node
// Builds the text that goes with the evidence to the tracker issue or the PR, from the delivery's evidence
// index.md and the config's evidence.noteTemplate (placeholders {{title}} {{id}} {{summary}} {{items}}).
// When the before/after pairs were composed side by side, the pair images replace the single ones.
// Writes note.md next to the evidence and prints it, plus where it goes (evidence.attachTo), and review.html: one
// page with every image and video, for the person, a reviewer or product to look at before anything is sent.
// Usage: note.mjs --id <delivery> [--summary "one paragraph"] [--json]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, evidenceDir, evidenceKept } from '../lib/config.mjs';
import { evidenceSettings, buildNote, readIndex, parseShot } from '../lib/evidence.mjs';

export function noteEntries(entries, settings) {
  const pairs = entries.filter((e) => e.pair);
  if (settings.beforeAfter !== 'side-by-side' || !pairs.length) return entries.filter((e) => !e.pair);
  const paired = new Set(pairs.map((e) => e.file.replace(/^pair--/, '')));
  return entries.filter((e) => e.pair || !parseShot(e.file) || !paired.has(e.file.replace(/^(before|after)--/, '')));
}

// One local page with every file of the note, in order, with its line: images inline, videos with controls.
export function reviewHtml(text, entries) {
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const lines = text.split('\n');
  const item = (e) => {
    const line = lines.find((l) => l.includes(`\`${e.file}\``)) || e.file;
    const label = esc(line.replace(/^-\s*/, '').replace(/\s*\(`[^`]+`\)$/, ''));
    const src = encodeURI(e.file);
    const media = /\.(mp4|webm|mov)$/i.test(e.file) ? `<video src="${src}" controls preload="metadata"></video>` : /\.(png|jpe?g|gif|webp)$/i.test(e.file) ? `<a href="${src}"><img src="${src}" alt="${label}"></a>` : `<a href="${src}">${esc(e.file)}</a>`;
    return `<section><h2>${label}</h2>${media}</section>`;
  };
  const intro = esc(lines.filter((l) => l.trim() && !l.startsWith('- ')).join('\n')).replace(/^## (.*)$/m, '<h1>$1</h1>').replace(/\n(?!<)/g, '<br>');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(lines[0].replace(/^#+\s*/, ''))}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:1100px;margin:24px auto;padding:0 16px;color:#1e293b}h1{font-size:24px}h2{font-size:16px;margin:28px 0 8px}img,video{max-width:100%;border:1px solid #cbd5e1;border-radius:6px}</style></head><body>${intro}${entries.map(item).join('')}</body></html>`;
}

export function attachTargets(config, settings) {
  const hasTracker = config.tracker?.kind && config.tracker.kind !== 'none';
  const hasHost = config.gitHost?.kind && config.gitHost.kind !== 'none' && config.gitHost.mode !== 'branch-only';
  const want = settings.attachTo;
  if (want === 'none') return [];
  const out = [];
  if ((want === 'tracker' || want === 'both') && hasTracker) out.push('tracker');
  if ((want === 'pr' || want === 'both' || (want === 'tracker' && !hasTracker)) && hasHost) out.push('pr');
  return out;
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  if (typeof flags.id !== 'string') { console.error('Usage: note.mjs --id <delivery> [--summary "..."] [--json]'); process.exit(2); }
  const { root, config } = loadConfig();
  const settings = evidenceSettings(config);
  const dir = evidenceDir(root, config, flags.id);
  const entries = noteEntries(readIndex(dir), settings);
  if (!entries.length) { console.error(`No evidence listed in ${path.relative(root, dir)}/index.md.`); process.exit(1); }
  const tpl = settings.noteTemplate && fs.existsSync(path.resolve(root, settings.noteTemplate)) ? fs.readFileSync(path.resolve(root, settings.noteTemplate), 'utf8') : '';
  const text = buildNote({ id: flags.id, summary: typeof flags.summary === 'string' ? flags.summary : '', entries, lang: config.languages?.specs, template: tpl });
  fs.writeFileSync(path.join(dir, 'note.md'), text);
  fs.writeFileSync(path.join(dir, 'review.html'), reviewHtml(text, entries));
  const out = { note: text, review: path.relative(root, path.join(dir, 'review.html')).split(path.sep).join('/'), files: entries.map((e) => path.join(path.relative(root, dir), e.file).split(path.sep).join('/')), attachTo: attachTargets(config, settings), kept: evidenceKept(root, config) };
  if (flags.json) console.log(JSON.stringify(out, null, 2));
  else console.log(`${text}\n---\nattach to: ${out.attachTo.join(' and ') || 'nowhere (no connection or attachTo none)'}; local copy ${out.kept ? 'kept' : 'deleted when the plan closes'}; to look at everything: ${out.review}`);
}
