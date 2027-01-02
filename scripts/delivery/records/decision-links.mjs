// What a decision record (ADR) in the change reaches: the specs, project skills and AGENTS.md that link it or cite its
// key terms, which may still state the rule it replaces (`check`), and the links the templates ask for both ways
// (scripts/docs/templates: the ADR's Consequences link each affected spec; the spec's Related links the ADR), one
// `missing` item for each side that lacks the other. A spec the change touches that links an ADR the ADR does not link
// back counts too.
import fs from 'node:fs';
import path from 'node:path';
import { walk, rel, norm } from './files.mjs';

const read = (root, f) => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch { return null; } };

// The folders that hold decision records: paths.decisions and a project's own (config.projects[].decisions).
export function decisionDirs(config) {
  return [...new Set([config.paths?.decisions || 'docs/adr', ...(config.projects || []).map((p) => p.decisions).filter(Boolean)].map(norm))];
}
const isAdr = (f, dirs) => /\.md$/i.test(f) && !/(^|\/)(README|index|template)\.md$/i.test(f) && dirs.some((d) => f.startsWith(`${d}/`));

// The section under `## <name>` up to the next `## `, or null when there is none.
export function section(text, name) {
  const m = new RegExp(`^##\\s+${name}\\b[^\\n]*\\n([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, 'im').exec(text);
  return m ? m[1] : null;
}

// The root-relative targets of the Markdown links in `text`, written in the file `from`.
export function linkTargets(text, from) {
  const out = new Set();
  for (const m of text.matchAll(/\]\(\s*<?([^)\s>#]+)[^)]*\)/g)) {
    const t = m[1];
    if (/^[a-z]+:/i.test(t)) continue;
    out.add(norm(path.posix.normalize(path.posix.join(path.posix.dirname(from), decodeURIComponent(t)))));
  }
  return out;
}

// Whether `text` (written in `from`) points at `target`: a link to it, or its path or name (without .md) in the text.
export function pointsAt(text, from, target, { specsDir } = {}) {
  if (linkTargets(text, from).has(target)) return true;
  const base = path.posix.basename(target, '.md');
  if (base !== 'spec' && new RegExp(`(^|[^\\w-])${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.md)?([^\\w-]|$)`).test(text)) return true;
  const short = specsDir && target.startsWith(`${specsDir}/`) ? target.slice(specsDir.length + 1) : null;
  return text.includes(target) || (!!short && short.includes('/') && text.includes(short));
}

// The ADR's number, as written in "ADR 0020", "ADR-0020" or "0020-" file names.
const numberOf = (adr) => (/^(\d{3,5})[-_]/.exec(path.posix.basename(adr)) || [])[1] || '';

// The ADR's key terms: code spans of its Decision section (the whole record when it has none) that read as an
// identifier (a dot, dash, slash, underscore, @, = or camelCase: `@nx/oxlint`, `sharedGlobals`, `cancel-in-progress`),
// not a plain word such as `code` or `main`, which every spec cites, and not a path to a spec or an ADR.
export function keyTerms(text) {
  const body = section(text, 'Decision') ?? text;
  const terms = new Set();
  for (const m of body.matchAll(/`([^`\n]{4,60})`/g)) {
    const t = m[1].trim();
    if (!/[a-z]/i.test(t) || /spec\.md$|\/adr\//i.test(t) || /^\d+$/.test(t)) continue;
    if (!/[./_@=-]|[a-z][A-Z]/.test(t)) continue;
    terms.add(t);
  }
  return [...terms].slice(0, 10);
}

// Whether `doc` cites `term` as a whole token, not inside a longer name.
const cites = (doc, term) => new RegExp(`(^|[^\\w@/.-])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\w/-]|$)`).test(doc);
// More than this many follow-ups for one record is noise: the rest are counted in one item.
const MAX_FOLLOW_UPS = 12;

export function decisionLinks(ctx) {
  const { root, config, inDiff, specsDir } = ctx;
  const dirs = decisionDirs(config);
  const changed = [...inDiff].filter((f) => read(root, f) !== null);
  const adrs = changed.filter((f) => isAdr(f, dirs));
  const specs = ctx.allSpecs || [];
  const skills = walk(path.join(root, '.claude', 'skills'), (q) => /\.md$/i.test(q)).map((q) => rel(root, q));
  const docs = [...specs, ...skills, ...(fs.existsSync(path.join(root, 'AGENTS.md')) ? ['AGENTS.md'] : [])];
  const text = new Map(docs.map((d) => [d, read(root, d) || '']));
  const missingLink = new Set();
  const flagMissing = (file, why) => { if (missingLink.has(`${file}|${why}`)) return; missingLink.add(`${file}|${why}`); ctx.push({ kind: 'decision link', project: '(workspace)', file, status: 'missing', why }); };

  const followUps = {}; const extra = {};
  for (const adr of adrs) {
    followUps[adr] = 0;
    const at = read(root, adr) || '';
    const name = path.posix.basename(adr, '.md');
    const num = numberOf(adr);
    const terms = keyTerms(at);
    for (const d of docs) {
      const t = text.get(d);
      const links = pointsAt(t, d, adr) || (num && new RegExp(`\\bADR[\\s-]?0*${Number(num)}\\b`, 'i').test(t));
      const cited = terms.filter((x) => cites(t, x));
      // A spec the ADR names is reviewed through the link checks below as well; here every doc that links or cites it.
      if (!inDiff.has(d) && (links || cited.length) && ++followUps[adr] > MAX_FOLLOW_UPS) { extra[adr] = (extra[adr] || 0) + 1; }
      else if (!inDiff.has(d) && (links || cited.length)) {
        ctx.push({ kind: 'decision follow-up', project: '(workspace)', file: d, status: 'check',
          why: `${links ? `links ${name}` : `cites ${cited.slice(0, 3).map((x) => `\`${x}\``).join(', ')} from ${name}`}: read it for the rule the decision replaces` });
      }
      if (!specs.includes(d)) continue;
      const adrNames = pointsAt(at, adr, d, { specsDir });
      if (adrNames && !links) flagMissing(d, `${name} names this spec, but the spec does not link the decision back: add it under Related`);
      if (links && !adrNames) flagMissing(adr, `${d} links this decision, but the decision does not name that spec: add it to Consequences with a link`);
    }
    if (extra[adr]) ctx.push({ kind: 'decision follow-up', project: '(workspace)', file: adr, status: 'check', why: `${extra[adr]} more doc(s) link or cite ${name}: search for its terms if the decision replaces a rule they state` });
  }
  // A spec the change touches that links an ADR the ADR does not link back.
  for (const s of changed.filter((f) => specs.includes(f))) {
    const st = text.get(s) || read(root, s) || '';
    const related = section(st, 'Related') ?? st;
    for (const target of linkTargets(related, s)) {
      if (!isAdr(target, dirs) || adrs.includes(target)) continue;
      const at = read(root, target);
      if (at === null) { flagMissing(s, `links ${target}, which does not exist`); continue; }
      if (!pointsAt(at, target, s, { specsDir })) flagMissing(target, `${s} links this decision, but the decision does not name that spec: add it to Consequences with a link`);
    }
  }
}
