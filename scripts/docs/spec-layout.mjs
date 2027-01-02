#!/usr/bin/env node
// Spec layout: one folder per subject, <paths.specs>/<area>/<subject>/spec.md, with glossary.md next to it only
// when the subject has its own terms. The global glossary (paths.glossary) keeps the project-wide terms and an
// index that links each term to the subject glossaries that define it.
//   spec-layout.mjs plan      lists the flat specs (<area>/<subject>.md) and where each would go (writes nothing)
//   spec-layout.mjs migrate   moves them: spec.md, the "Terms" section into glossary.md, links rewritten, index refreshed
//   spec-layout.mjs index     rebuilds the index of the global glossary from the subject glossaries, plus the list of
//                             words that several subjects define differently
//   spec-layout.mjs retire <area>/<subject> --reason "<why>" [--replaced-by <area>/<subject>]
//                             moves a subject's folder to <area>/_retired/<subject>/ with a History row, and refreshes the index
//   spec-layout.mjs next-adr [--for <file>]
//                             prints the next free decision record number (NNNN) and its folder: paths.decisions, or the
//                             project's own `decisions` for the file given; counts the working tree and every local
//                             branch, and names numbers used twice (spec-layout/next-adr.mjs)
// Add --json for machine output.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, configFor } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { nextAdrNumber } from './spec-layout/next-adr.mjs';
import { HEADINGS, SPEC_FILE, GLOSSARY_FILE, RETIRED_DIR, sectionRange, appendHistoryRow } from '../lib/specs.mjs';
import { relPosix } from '../lib/run.mjs';

const SKIP = new Set([SPEC_FILE, GLOSSARY_FILE, 'README.md', 'index.md']);
const posix = (p) => p.split(path.sep).join('/');

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== RETIRED_DIR) walk(p, out); } else out.push(p);
  }
  return out;
}

export function planLayout(root, config) {
  const specsDir = path.join(root, config.paths.specs);
  const moves = walk(specsDir)
    .filter((f) => f.endsWith('.md') && !SKIP.has(path.basename(f)))
    // A file beside a subject's spec.md (examples.md, notes.md) belongs to that subject, not a flat spec.
    .filter((f) => !fs.existsSync(path.join(path.dirname(f), SPEC_FILE)))
    .map((f) => ({ from: relPosix(root, f), to: relPosix(root, path.join(f.slice(0, -3), SPEC_FILE)) }));
  return { specs: posix(config.paths.specs), moves };
}

// Bullets of the "Terms" section that are real terms (not template placeholders).
function termsOf(text) {
  const r = sectionRange(text, HEADINGS.terms);
  if (!r) return { range: null, items: [], heading: null };
  const items = r.lines.slice(r.start + 1, r.end).filter((l) => /^\s*[-*]\s+\S/.test(l) && !/\{\{/.test(l));
  return { range: r, items, heading: r.lines[r.start].replace(/^##\s+/, '').trim() };
}

function rewriteLinks(text, fromDir, toDir, moved) {
  return text.replace(/\]\(([^)\s#]+\.md)(#[^)]*)?\)/g, (m, target, hash = '') => {
    if (/^[a-z]+:/i.test(target)) return m;
    const abs = path.resolve(fromDir, target);
    const dest = moved.get(abs) || abs;
    if (dest === abs && fromDir === toDir) return m;
    let rel = posix(path.relative(toDir, dest));
    if (!rel.startsWith('.')) rel = rel || path.basename(dest);
    return `](${rel}${hash})`;
  });
}

export function migrateLayout(root, config) {
  const plan = planLayout(root, config);
  const specsDir = path.join(root, config.paths.specs);
  const moved = new Map(plan.moves.map((m) => [path.join(root, m.from), path.join(root, m.to)]));
  const plain = plan.moves.map((m) => {
    const oldRel = posix(path.relative(specsDir, path.join(root, m.from)));
    return { re: new RegExp(`(?<![\\w./-])((?:${escapeRe(plan.specs)}/)?)${escapeRe(oldRel)}(?![\\w-])`, 'g'), to: posix(path.relative(specsDir, path.join(root, m.to))) };
  });
  const glossaries = [];
  for (const [from, to] of moved) {
    let text = rewriteLinks(fs.readFileSync(from, 'utf8'), path.dirname(from), path.dirname(to), moved);
    const t = termsOf(text);
    if (t.range) {
      const lines = t.range.lines;
      if (t.items.length) {
        const title = (text.match(/^#\s+(.+)$/m) || [])[1]?.trim() || path.basename(path.dirname(to));
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.writeFileSync(path.join(path.dirname(to), GLOSSARY_FILE), `# ${t.heading}: ${title}\n\n${t.items.join('\n')}\n`);
        glossaries.push(relPosix(root, path.join(path.dirname(to), GLOSSARY_FILE)));
        lines.splice(t.range.start + 1, t.range.end - t.range.start - 1, '', `[${GLOSSARY_FILE}](${GLOSSARY_FILE})`, '');
      } else lines.splice(t.range.start, t.range.end - t.range.start);
      text = lines.join('\n');
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, text);
    fs.rmSync(from);
  }
  // Links and plain mentions in the other docs and in AGENTS.md.
  const others = [...walk(path.join(root, path.dirname(config.paths.specs))).filter((f) => f.endsWith('.md')), path.join(root, 'AGENTS.md'), path.join(root, 'CLAUDE.md')]
    .filter((f, i, a) => fs.existsSync(f) && a.indexOf(f) === i);
  for (const f of others) {
    const before = fs.readFileSync(f, 'utf8');
    let text = moved.size && ![...moved.values()].includes(f) ? rewriteLinks(before, path.dirname(f), path.dirname(f), moved) : before;
    for (const p of plain) text = text.replace(p.re, (m, prefix) => `${prefix}${p.to}`);
    if (text !== before) fs.writeFileSync(f, text);
  }
  const index = refreshIndex(root, config);
  return { ...plan, glossaries, index };
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

const LABELS = {
  pt: { index: 'Índice', term: 'Termo', where: 'Glossários', same: 'Mesma palavra, outro sentido', subject: 'Assunto', meaning: 'Sentido', retired: 'aposentado', replaced: 'substituído por' },
  es: { index: 'Índice', term: 'Término', where: 'Glosarios', same: 'Misma palabra, otro sentido', subject: 'Asunto', meaning: 'Sentido', retired: 'retirado', replaced: 'reemplazado por' },
  en: { index: 'Index', term: 'Term', where: 'Glossaries', same: 'Same word, different meaning', subject: 'Subject', meaning: 'Meaning', retired: 'retired', replaced: 'replaced by' },
};
const labelsFor = (config) => LABELS[String(config.languages?.specs || 'en').slice(0, 2).toLowerCase()] || LABELS.en;

function replaceSection(text, names, block) {
  const r = sectionRange(text, names);
  if (r) { r.lines.splice(r.start, r.end - r.start, ...block); return r.lines.join('\n'); }
  return block.length ? `${text.trimEnd()}\n\n${block.join('\n')}` : text;
}
const cell = (s) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

// Rebuilds the global glossary's index table: each term of a subject glossary → links to the glossaries that define it.
export function refreshIndex(root, config) {
  const file = path.join(root, config.paths.glossary);
  const specsDir = path.join(root, config.paths.specs);
  const L = labelsFor(config);
  const terms = new Map();
  for (const g of walk(specsDir).filter((f) => path.basename(f) === GLOSSARY_FILE).sort()) {
    const rel = posix(path.relative(path.dirname(file), g));
    const label = posix(path.relative(specsDir, path.dirname(g)));
    for (const l of fs.readFileSync(g, 'utf8').split('\n')) {
      const m = l.match(/^\s*[-*]\s+\**([^:*]+?)\**\s*:\s*(.*)$/);
      if (!m) continue;
      const key = m[1].trim();
      if (!terms.has(key.toLowerCase())) terms.set(key.toLowerCase(), { term: key, links: [], meanings: [] });
      const t = terms.get(key.toLowerCase());
      t.links.push(`[${label}](${rel})`);
      t.meanings.push({ link: `[${label}](${rel})`, text: m[2].trim() });
    }
  }
  const sorted = [...terms.values()].sort((a, b) => a.term.localeCompare(b.term));
  const rows = sorted.map((t) => `| ${t.term} | ${t.links.join(', ')} |`);
  // A word defined by several subjects: show each meaning side by side, so a reader (or the AI) picks the right one.
  const shared = sorted.filter((t) => t.meanings.length > 1);
  const sameRows = shared.flatMap((t) => t.meanings.map((m) => `| ${t.term} | ${m.link} | ${cell(m.text.length > 120 ? `${m.text.slice(0, 117)}...` : m.text)} |`));
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : `# Glossary\n`;
  const r = sectionRange(text, HEADINGS.index);
  const heading = r ? r.lines[r.start] : `## ${L.index}`;
  text = replaceSection(text, HEADINGS.index, [heading, '', `| ${L.term} | ${L.where} |`, '|---|---|', ...rows, '']);
  const s = sectionRange(text, HEADINGS.sameWord);
  const sameHeading = s ? s.lines[s.start] : `## ${L.same}`;
  text = replaceSection(text, HEADINGS.sameWord, shared.length ? [sameHeading, '', `| ${L.term} | ${L.subject} | ${L.meaning} |`, '|---|---|---|', ...sameRows, ''] : []);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text.endsWith('\n') ? text : `${text}\n`);
  return { file: relPosix(root, file), terms: rows.length, sameWord: shared.map((t) => t.term) };
}

// Moves <area>/<subject>/ to <area>/_retired/<subject>/, adds a History row saying why, and refreshes the index.
// Links from other specs are left as they are on purpose: the reviewer and the person see them and decide.
export function retireSubject(root, config, subject, { reason, replacedBy, date = new Date().toISOString().slice(0, 10) } = {}) {
  const specsDir = path.join(root, config.paths.specs);
  const rel = posix(subject).replace(/\/spec\.md$/, '').replace(/^\/+|\/+$/g, '');
  const parts = rel.split('/');
  if (parts.length < 2 || parts.includes(RETIRED_DIR) || parts.includes('..')) throw new Error(`expected <area>/<subject>, got "${subject}"`);
  const from = path.join(specsDir, rel);
  if (!fs.existsSync(path.join(from, SPEC_FILE))) throw new Error(`no ${SPEC_FILE} in ${relPosix(root, from)}`);
  if (!reason) throw new Error('--reason is required: the History row has to say why');
  const to = path.join(specsDir, ...parts.slice(0, -1), RETIRED_DIR, parts[parts.length - 1]);
  if (fs.existsSync(to)) throw new Error(`${relPosix(root, to)} already exists`);
  const L = labelsFor(config);
  const change = replacedBy ? `${L.retired}, ${L.replaced} ${replacedBy}` : L.retired;
  appendHistoryRow(path.join(from, SPEC_FILE), [date, change, cell(reason), '-']);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
  const linkers = walk(specsDir).filter((f) => f.endsWith('.md') && fs.readFileSync(f, 'utf8').includes(rel)).map((f) => relPosix(root, f));
  const index = refreshIndex(root, config);
  return { from: relPosix(root, from), to: relPosix(root, to), stillLinkedFrom: linkers, index };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const cmd = _[0] || 'plan';
  const { root, configured, config } = loadConfig();
  if (!configured) { console.error('zero-friction is not set up here (no .zero-friction/config.json).'); process.exit(2); }
  let r;
  if (cmd === 'plan') r = planLayout(root, config);
  else if (cmd === 'migrate') r = migrateLayout(root, config);
  else if (cmd === 'index') r = refreshIndex(root, config);
  else if (cmd === 'retire') {
    try { r = retireSubject(root, config, _[1] || '', { reason: flags.reason, replacedBy: flags['replaced-by'] }); }
    catch (e) { console.error(e.message); process.exit(1); }
  }
  else if (cmd === 'next-adr') {
    const dir = typeof flags.for === 'string' ? configFor(config, flags.for.replace(/\\/g, '/'), matches).decisions : (config.paths?.decisions || 'docs/adr');
    r = nextAdrNumber(root, dir);
  }
  else { console.error('Usage: spec-layout.mjs plan | migrate | index | retire <area>/<subject> --reason "<why>" [--replaced-by <area>/<subject>] | next-adr [--for <file>] [--json]'); process.exit(2); }
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else if (cmd === 'index') console.log(`${r.terms} term(s) in the index of ${r.file}${r.sameWord.length ? `; defined differently by several subjects: ${r.sameWord.join(', ')}` : ''}`);
  else if (cmd === 'next-adr') {
    console.log(`${r.next} in ${r.dir}/ (${r.highest ? `highest in use: ${r.highest}` : 'the folder has none yet'}): ${r.dir}/${r.next}-<kebab-title>.md`);
    for (const d of r.duplicates) console.log(`number ${d.number} is used twice: ${d.files.map((f) => `${f.file}${f.where === 'working tree' ? '' : ` (on ${f.where})`}`).join(', ')}; renumber the newer one and fix its links`);
  }
  else if (cmd === 'retire') {
    console.log(`moved ${r.from} -> ${r.to}`);
    if (r.stillLinkedFrom.length) console.log(`still linked from (update or keep on purpose): ${r.stillLinkedFrom.join(', ')}`);
  }
  else {
    if (!r.moves.length) console.log('Every spec already uses the folder layout.');
    for (const m of r.moves) console.log(`${cmd === 'plan' ? 'would move' : 'moved'} ${m.from} -> ${m.to}`);
    if (r.glossaries?.length) console.log(`glossaries: ${r.glossaries.join(', ')}`);
    if (r.index) console.log(`${r.index.terms} term(s) in the index of ${r.index.file}`);
  }
}
