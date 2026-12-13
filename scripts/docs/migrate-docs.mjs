#!/usr/bin/env node
// Proposes (--plan) and executes (--apply) a migration of existing docs to the zero-friction layout.
// --plan only writes .zero-friction/migration.json. --apply executes an approved mapping.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot } from '../lib/config.mjs';
import { appendHistoryRow, HEADINGS, sectionRange } from '../lib/specs.mjs';
import { detectDocs, decisionsDir } from './detect-docs.mjs';

const today = () => new Date().toISOString().slice(0, 10);
const read = (root, p) => fs.readFileSync(path.join(root, p), 'utf8');
const firstLine = (text, rx) => (text.match(rx) || [])[1]?.trim();

function summaryOf(text) {
  const why = text.match(/^##\s+Why\s*\n+([^\n#]+)/m);
  if (why) return why[1].trim();
  return firstLine(text, /^#\s+(.+)$/m) || '';
}

export function planMigration(root, onlyFormat) {
  const entries = [];
  const formats = detectDocs(root).formats;
  for (const f of formats) {
    if (onlyFormat && f.format !== onlyFormat) continue;
    if (f.format === 'openspec') {
      for (const cap of f.items.specs) entries.push({ kind: 'spec', source: `openspec/specs/${cap}/spec.md`, target: `docs/specs/${cap}/spec.md`, note: 'choose the area folder (components, shared, foundations, packages, project)' });
      for (const ch of f.items.changes) entries.push({ kind: 'plan', source: `openspec/changes/${ch}`, target: `.zero-friction/deliveries/${ch}/plan.md` });
      for (const ar of f.items.archived) {
        const dir = `openspec/changes/archive/${ar}`;
        const date = (ar.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || today();
        const proposal = fs.existsSync(path.join(root, dir, 'proposal.md')) ? read(root, `${dir}/proposal.md`) : '';
        const caps = fs.existsSync(path.join(root, dir, 'specs')) ? fs.readdirSync(path.join(root, dir, 'specs')) : [];
        const change = firstLine(proposal, /^#\s+(?:Change:\s*)?(.+)$/m) || ar.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-/g, ' ');
        for (const cap of caps.length ? caps : ['unknown']) entries.push({ kind: 'history', source: dir, target: `docs/specs/${cap}/spec.md`, date, change, reason: summaryOf(proposal) || '-', issue: '-' });
      }
    }
    if (f.format === 'mattpocock') {
      for (const s of f.items.scratch) {
        if (fs.existsSync(path.join(root, `.scratch/${s}/spec.md`))) entries.push({ kind: 'spec', source: `.scratch/${s}/spec.md`, target: `docs/specs/${s}/spec.md`, note: 'specs of the same subject merge into one target' });
        const issues = path.join(root, `.scratch/${s}/issues`);
        if (fs.existsSync(issues)) for (const i of fs.readdirSync(issues).filter((x) => x.endsWith('.md'))) {
          const t = fs.readFileSync(path.join(issues, i), 'utf8');
          const done = /status:\s*(done|closed)/i.test(t) || (/- \[x\]/i.test(t) && !/- \[ \]/.test(t));
          entries.push(done ? { kind: 'delete', source: `.scratch/${s}/issues/${i}`, note: 'finished ticket' } : { kind: 'plan', source: `.scratch/${s}/issues/${i}`, target: `.zero-friction/deliveries/${s}/plan.md` });
        }
      }
      for (const g of f.items.glossary) entries.push({ kind: 'glossary', source: g, target: 'docs/GLOSSARY.md', note: 'terms used by one subject move to that subject\'s glossary.md' });
      const adrTarget = decisionsDir(root);
      if (f.items.adrDir !== adrTarget) for (const a of f.items.adrs) entries.push({ kind: 'decision', source: `${f.items.adrDir}/${a}`, target: `${adrTarget}/${a}`, note: 'an ADR about one subject becomes a History row instead (kind history)' });
    }
    if (f.format === 'speckit') {
      if (f.counts.constitution) entries.push({ kind: 'spec', source: '.specify/memory/constitution.md', target: 'docs/specs/project/conventions/spec.md' });
      for (const feat of f.items.features) {
        if (fs.existsSync(path.join(root, `specs/${feat}/spec.md`))) entries.push({ kind: 'spec', source: `specs/${feat}/spec.md`, target: `docs/specs/${feat.replace(/^\d{3}-/, '')}/spec.md`, note: 'features of the same subject merge' });
        for (const extra of ['plan.md', 'tasks.md', 'research.md']) if (fs.existsSync(path.join(root, `specs/${feat}/${extra}`))) entries.push({ kind: 'delete', source: `specs/${feat}/${extra}`, note: 'implementation notes of a finished feature' });
      }
    }
    if (f.format === 'custom') for (const folder of f.items.folders) entries.push({ kind: 'keep', source: `${folder}/`, note: 'unknown format: show a sample and ask what it is' });
  }
  // ADRs already in paths.decisions stay, but a migration is when each one gets reviewed: one about a single subject becomes a History row.
  if (entries.length || formats.some((f) => f.format !== 'zero-friction' && (!onlyFormat || f.format === onlyFormat))) {
    const adrTarget = decisionsDir(root);
    const dir = path.join(root, adrTarget);
    if (fs.existsSync(dir)) for (const a of fs.readdirSync(dir).filter((x) => x.endsWith('.md')).sort()) {
      entries.push({ kind: 'keep', source: `${adrTarget}/${a}`, note: 'already in paths.decisions; if it is about one subject, change to kind history on that spec' });
    }
  }
  return { root, created: today(), entries };
}

function rm(root, rel) { fs.rmSync(path.join(root, rel), { recursive: true, force: true }); }
function pruneEmpty(root, rel) {
  const top = path.resolve(root);
  let dir = path.dirname(path.resolve(top, rel));
  while (!path.relative(top, dir).startsWith('..') && dir !== top && fs.existsSync(dir) && !fs.readdirSync(dir).length) { fs.rmdirSync(dir); dir = path.dirname(dir); }
}

function readSource(root, src) {
  const abs = path.join(root, src);
  if (!fs.existsSync(abs)) throw new Error(`Source not found: ${src}`);
  if (fs.statSync(abs).isDirectory()) {
    return fs.readdirSync(abs).filter((f) => f.endsWith('.md')).sort().map((f) => fs.readFileSync(path.join(abs, f), 'utf8').trim()).join('\n\n');
  }
  return fs.readFileSync(abs, 'utf8');
}

function writeSpec(root, target, source, content) {
  const abs = path.join(root, target);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (!fs.existsSync(abs)) {
    fs.writeFileSync(abs, content.trim() + '\n');
  } else {
    const text = fs.readFileSync(abs, 'utf8');
    const block = `## Imported from ${source}\n\n${content.replace(/^#\s.*\n/, '').trim()}\n`;
    const r = sectionRange(text, HEADINGS.history);
    if (r) { r.lines.splice(r.start, 0, block); fs.writeFileSync(abs, r.lines.join('\n')); }
    else fs.writeFileSync(abs, `${text.trimEnd()}\n\n${block}`);
  }
  appendHistoryRow(abs, [today(), `Imported from ${source}`, 'docs migration', '-']);
}

export function applyMigration(root, mapping) {
  const done = [];
  const removeAfter = new Set();
  for (const e of mapping.entries) {
    switch (e.kind) {
      case 'keep': break;
      case 'spec': writeSpec(root, e.target, e.source, readSource(root, e.source)); removeAfter.add(e.source); break;
      case 'history':
        appendHistoryRow(path.join(root, e.target), [e.date || today(), e.change, e.reason || '-', e.issue || '-']);
        removeAfter.add(e.source); break;
      case 'plan': {
        const abs = path.join(root, e.target);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        const prev = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8').trimEnd() + '\n\n' : `# ${path.basename(path.dirname(abs))}\n\n`;
        fs.writeFileSync(abs, `${prev}## Imported from ${e.source}\n\n${readSource(root, e.source).trim()}\n`);
        removeAfter.add(e.source); break;
      }
      case 'decision': {
        let target = e.target;
        const dir = path.join(root, path.dirname(target));
        fs.mkdirSync(dir, { recursive: true });
        const nums = fs.readdirSync(dir).map((f) => parseInt(f, 10)).filter((n) => !Number.isNaN(n));
        const num = parseInt(path.basename(target), 10);
        if (Number.isNaN(num) || nums.includes(num)) {
          const next = String((nums.length ? Math.max(...nums) : 0) + 1).padStart(4, '0');
          target = path.join(path.dirname(target), `${next}-${path.basename(target).replace(/^\d+-/, '')}`);
        }
        fs.writeFileSync(path.join(root, target), readSource(root, e.source));
        removeAfter.add(e.source); e.target = target; break;
      }
      case 'glossary': {
        const abs = path.join(root, e.target);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        const prev = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8').trimEnd() + '\n\n' : '# Glossary\n\n';
        fs.writeFileSync(abs, `${prev}## Imported from ${e.source}\n\n${readSource(root, e.source).replace(/^#\s.*\n/, '').trim()}\n`);
        removeAfter.add(e.source); break;
      }
      case 'delete': removeAfter.add(e.source); break;
      default: throw new Error(`Unknown kind "${e.kind}" for ${e.source}`);
    }
    done.push(e);
  }
  for (const src of removeAfter) { rm(root, src); pruneEmpty(root, src); }
  return { applied: done.length, removed: [...removeAfter] };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['plan', 'apply', 'json']);
  const root = flags.root || findProjectRoot();
  const mappingFile = path.join(root, flags.mapping || '.zero-friction/migration.json');
  if (flags.plan) {
    const plan = planMigration(root, typeof flags.format === 'string' ? flags.format : undefined);
    fs.mkdirSync(path.dirname(mappingFile), { recursive: true });
    fs.writeFileSync(mappingFile, JSON.stringify(plan, null, 2) + '\n');
    if (flags.json) console.log(JSON.stringify(plan, null, 2));
    else {
      console.log(`Proposed mapping (${plan.entries.length} entries) written to ${path.relative(root, mappingFile).split(path.sep).join('/')}. Nothing else changed.`);
      for (const e of plan.entries) console.log(`- ${e.kind}: ${e.source}${e.target ? ` → ${e.target}` : ''}${e.note ? `  (${e.note})` : ''}`);
    }
  } else if (flags.apply) {
    if (!fs.existsSync(mappingFile)) { console.error(`No mapping at ${mappingFile}. Run --plan first and get the person's yes.`); process.exit(1); }
    const result = applyMigration(root, JSON.parse(fs.readFileSync(mappingFile, 'utf8')));
    fs.rmSync(mappingFile);
    console.log(flags.json ? JSON.stringify(result) : `Applied ${result.applied} entries; removed ${result.removed.length} sources.`);
  } else {
    console.error('Usage: migrate-docs.mjs --plan [--format openspec|mattpocock|speckit] | --apply [--mapping file]');
    process.exit(2);
  }
}
