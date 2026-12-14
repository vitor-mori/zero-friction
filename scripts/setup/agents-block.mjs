#!/usr/bin/env node
// Writes the zero-friction block of AGENTS.md from scripts/setup/templates/agents-block.md, with the folders the
// project's config names (paths.specs, paths.decisions, paths.glossary, and a library's own ADR folder).
// Replaces what sits between the markers, appends the block when there are none, and creates AGENTS.md if missing.
//
// Usage: agents-block.mjs [--root <dir>] [--reference <folder>[,<folder>]] [--file AGENTS.md] [--dry-run]
//   --reference  folders of docs kept as reference (an older format the person chose to keep); new docs go in the format above
// Prints the block; with --dry-run writes nothing. Exit 1 when the markers are broken (a start without an end).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { loadConfig, PLUGIN_ROOT } from '../lib/config.mjs';

export const START = '<!-- zero-friction:start -->';
export const END = '<!-- zero-friction:end -->';
const trim = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');

export function renderBlock(config, references = []) {
  const tpl = fs.readFileSync(path.join(PLUGIN_ROOT, 'scripts', 'setup', 'templates', 'agents-block.md'), 'utf8');
  const paths = config.paths || {};
  const projectLines = (config.projects || []).filter((p) => p.decisions)
    .map((p) => `- ${p.name} (\`${trim(p.path)}\`) keeps its own ADRs in \`${trim(p.decisions)}/\`.\n`).join('');
  const referenceLines = references.map((f) => `- \`${trim(f)}/\` holds older docs kept as reference; new docs use the format above.\n`).join('');
  return tpl
    .replace(/\{\{specs\}\}/g, trim(paths.specs || 'docs/specs'))
    .replace(/\{\{adr\}\}/g, trim(paths.decisions || 'docs/adr'))
    .replace(/\{\{glossary\}\}/g, trim(paths.glossary || 'docs/GLOSSARY.md'))
    .replace('{{projectLines}}', projectLines)
    .replace('{{referenceLines}}', referenceLines)
    .trimEnd() + '\n';
}

// The file's text with the block in place: replaced between the markers, or appended after one blank line.
export function placeBlock(text, block) {
  const s = text.indexOf(START); const e = text.indexOf(END);
  if (s >= 0 && e < s) throw new Error('AGENTS.md has a zero-friction start marker without an end marker after it');
  if (s >= 0) return text.slice(0, s) + block.trimEnd() + text.slice(e + END.length);
  if (!text.trim()) return block;
  return text.replace(/\s*$/, '\n\n') + block;
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['dry-run']);
  const { root, config } = loadConfig(flags.root || process.cwd());
  const file = path.join(root, typeof flags.file === 'string' ? flags.file : 'AGENTS.md');
  const block = renderBlock(config, list(flags.reference));
  try {
    const next = placeBlock(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', block);
    if (!flags['dry-run']) fs.writeFileSync(file, next);
    process.stdout.write(block);
  } catch (e) { console.error(e.message); process.exit(1); }
}
