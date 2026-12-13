#!/usr/bin/env node
// Detects documentation formats in a project. Read-only.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot, loadConfig } from '../lib/config.mjs';
import { planLayout } from './spec-layout.mjs';

const ex = (root, p) => fs.existsSync(path.join(root, p));
const dirs = (root, p) => (ex(root, p) ? fs.readdirSync(path.join(root, p), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : []);
const files = (root, p, rx = /\.md$/) => (ex(root, p) ? fs.readdirSync(path.join(root, p)).filter((f) => rx.test(f)).sort() : []);

// The ADR folder zero-friction writes to: paths.decisions (default docs/adr). In a project already set up it is
// the project's own, not a format to migrate; docs/decisions was the default before 0.3.4.
export function decisionsDir(root) {
  try { return String(loadConfig(root).config.paths?.decisions || 'docs/adr').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, ''); }
  catch { return 'docs/adr'; }
}

export function detectDocs(root) {
  const formats = [];
  const configured = ex(root, '.zero-friction/config.json');
  const ours = configured ? decisionsDir(root) : null;
  if (ex(root, 'openspec')) {
    const specs = dirs(root, 'openspec/specs').filter((d) => ex(root, `openspec/specs/${d}/spec.md`));
    const changes = dirs(root, 'openspec/changes').filter((d) => d !== 'archive');
    const archived = dirs(root, 'openspec/changes/archive');
    formats.push({ format: 'openspec', signals: ['openspec/'], counts: { specs: specs.length, openChanges: changes.length, archivedChanges: archived.length }, items: { specs, changes, archived } });
  }
  const scratch = dirs(root, '.scratch').filter((d) => ex(root, `.scratch/${d}/spec.md`) || ex(root, `.scratch/${d}/issues`));
  const glossary = ['GLOSSARY.md', 'CONTEXT.md'].filter((f) => ex(root, f));
  const adrDir = ['docs/adr', 'adr', 'doc/adr'].find((d) => d !== ours && ex(root, d));
  const adrs = adrDir ? files(root, adrDir) : [];
  if (scratch.length || adrs.length || (glossary.length && (scratch.length || adrs.length))) {
    const signals = [scratch.length && '.scratch/', ...glossary, adrDir && `${adrDir}/`].filter(Boolean);
    formats.push({ format: 'mattpocock', signals, counts: { specs: scratch.filter((d) => ex(root, `.scratch/${d}/spec.md`)).length, issueFolders: scratch.filter((d) => ex(root, `.scratch/${d}/issues`)).length, adrs: adrs.length, glossaries: glossary.length }, items: { scratch, glossary, adrDir, adrs } });
  }
  const skSpecs = dirs(root, 'specs').filter((d) => /^\d{3}-/.test(d));
  if (ex(root, '.specify') || skSpecs.length) {
    formats.push({ format: 'speckit', signals: [ex(root, '.specify') && '.specify/', skSpecs.length && 'specs/NNN-*/'].filter(Boolean), counts: { features: skSpecs.length, constitution: ex(root, '.specify/memory/constitution.md') ? 1 : 0 }, items: { features: skSpecs } });
  }
  if (ex(root, '.zero-friction/config.json') || ex(root, 'docs/specs')) {
    // Specs still in the flat layout (<area>/<subject>.md) are listed so setup offers spec-layout.mjs migrate.
    let flat = [];
    try { flat = planLayout(root, loadConfig(root).config).moves.map((m) => m.from); } catch { /* no config yet */ }
    formats.push({ format: 'zero-friction', signals: ['docs/specs/', '.zero-friction/'].filter((p) => ex(root, p)), counts: flat.length ? { flatSpecs: flat.length } : {}, items: { flatSpecs: flat } });
  }
  const claimed = new Set(['openspec', '.scratch', 'specs', '.specify', 'docs/specs', 'docs/decisions', ours, adrDir].filter(Boolean));
  const custom = [];
  for (const base of ['', 'docs/', 'doc/']) {
    for (const name of ['spec', 'specs', 'requirements', 'adr', 'adrs', 'decisions', 'glossary', 'rfcs', 'design']) {
      const p = `${base}${name}`;
      if (ex(root, p) && fs.statSync(path.join(root, p)).isDirectory() && !claimed.has(p) && !(p === 'specs' && skSpecs.length)) custom.push(p);
    }
  }
  if (custom.length) formats.push({ format: 'custom', signals: custom.map((c) => `${c}/`), counts: Object.fromEntries(custom.map((c) => [c, files(root, c).length])), items: { folders: custom } });
  return { root, formats };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const result = detectDocs(flags.root || findProjectRoot());
  if (flags.json) console.log(JSON.stringify(result, null, 2));
  else if (!result.formats.length) console.log('No documentation format found.');
  else for (const f of result.formats) console.log(`${f.format}: ${f.signals.join(', ')} ${JSON.stringify(f.counts)}`);
}
