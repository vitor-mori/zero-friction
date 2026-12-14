// Helpers for subject specs. Section titles may be in the project's spec language.
import fs from 'node:fs';
import path from 'node:path';

export const HEADINGS = {
  history: ['History', 'Histórico', 'Historico', 'Historial'],
  divergences: ['DS divergences', 'Divergências do DS', 'Divergencias do DS', 'Divergencias del DS'],
  terms: ['Terms', 'Termos', 'Términos', 'Terminos'],
  index: ['Index', 'Índice', 'Indice'],
  sameWord: ['Same word, different meaning', 'Mesma palavra, outro sentido', 'Misma palabra, otro sentido'],
  openQuestions: ['Open questions', 'Perguntas em aberto', 'Preguntas abiertas'],
};

// Layout: <paths.specs>/<area>/<subject>/spec.md, plus glossary.md next to it only when the subject has its own terms.
export const SPEC_FILE = 'spec.md';
export const GLOSSARY_FILE = 'glossary.md';
// Retired subjects move to <area>/_retired/<subject>/ and drop out of searches, the index and checks.
export const RETIRED_DIR = '_retired';

export function sectionRange(text, names) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => { const m = l.match(/^##\s+(.+?)\s*$/); return m && names.some((n) => n.toLowerCase() === m[1].toLowerCase()); });
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^##?\s/.test(l));
  if (end < 0) end = lines.length;
  return { start, end, lines };
}

// Table rows (as arrays of cells) of a section, header and separator excluded.
export function tableRows(text, names) {
  const r = sectionRange(text, names);
  if (!r) return [];
  return r.lines.slice(r.start + 1, r.end).filter((l) => /^\s*\|/.test(l)).slice(2)
    .map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
}

export function appendHistoryRow(file, cells) {
  const row = `| ${cells.join(' | ')} |`;
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : `# ${path.basename(file, '.md')}\n`;
  const r = sectionRange(text, HEADINGS.history);
  if (!r) {
    text = `${text.replace(/\s*$/, '')}\n\n## History\n\n| Date | Change | Reason | Issue |\n|---|---|---|---|\n${row}\n`;
  } else {
    let last = r.start;
    for (let i = r.start + 1; i < r.end; i++) if (/^\s*\|/.test(r.lines[i])) last = i;
    if (last === r.start) r.lines.splice(r.start + 1, 0, '', '| Date | Change | Reason | Issue |', '|---|---|---|---|', row);
    else r.lines.splice(last + 1, 0, row);
    text = r.lines.join('\n');
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

// Bullets of a spec's (or plan's) "Open questions" section: questions the doc does not settle yet.
export function openQuestions(text) {
  const r = sectionRange(text, HEADINGS.openQuestions);
  if (!r) return [];
  return r.lines.slice(r.start + 1, r.end).map((l) => l.match(/^\s*[-*]\s+(.+)$/)?.[1]?.trim()).filter(Boolean);
}

// Adds one question to the "Open questions" section, created right before History (or at the end). Skips a duplicate.
export function addOpenQuestion(file, question) {
  const q = question.replace(/\s+/g, ' ').trim();
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : `# ${path.basename(file, '.md')}\n`;
  if (openQuestions(text).some((x) => x.toLowerCase() === q.toLowerCase())) return false;
  const r = sectionRange(text, HEADINGS.openQuestions);
  if (r) {
    let last = r.start;
    for (let i = r.start + 1; i < r.end; i++) if (r.lines[i].trim()) last = i;
    r.lines.splice(last + 1, 0, ...(last === r.start ? ['', `- ${q}`] : [`- ${q}`]));
    text = r.lines.join('\n');
  } else {
    const h = sectionRange(text, HEADINGS.history);
    const block = ['## Open questions', '', `- ${q}`, ''];
    if (h) { h.lines.splice(h.start, 0, ...block); text = h.lines.join('\n'); }
    else text = `${text.replace(/\s*$/, '')}\n\n${block.join('\n')}`;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text.endsWith('\n') ? text : `${text}\n`);
  return true;
}

export function listSpecs(specsDir) {
  const out = [];
  if (!fs.existsSync(specsDir)) return out;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== RETIRED_DIR) walk(p); } else if (e.name.endsWith('.md') && e.name !== GLOSSARY_FILE) out.push(p); } };
  walk(specsDir);
  return out.sort();
}
