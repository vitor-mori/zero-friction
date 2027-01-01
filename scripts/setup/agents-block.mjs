#!/usr/bin/env node
// Writes the zero-friction block of AGENTS.md from scripts/setup/templates/agents-block.md, with the folders the
// project's config names (paths.specs, paths.decisions, paths.glossary, and a library's own ADR folder).
// Replaces what sits between the markers, appends the block when there are none, and creates AGENTS.md if missing.
//
// Usage: agents-block.mjs [--root <dir>] [--reference <folder>[,<folder>]] [--file AGENTS.md] [--dry-run]
//   --reference  folders of docs kept as reference (an older format the person chose to keep); new docs go in the format above
// Also adds an import of AGENTS.md to CLAUDE.md or .claude/CLAUDE.md when one exists, so Claude reads the block,
// and writes .zero-friction/bin/zf.mjs, the command the block gives every agent for the plugin's scripts.
// Prints the block; with --dry-run writes nothing. Exit 1 when the markers are broken (a start without an end), or
// when the project has no config (nothing is written then).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { loadConfig, PLUGIN_ROOT } from '../lib/config.mjs';
import { resolve as resolveCommits, scopesFor } from '../commits/commit-convention.mjs';
import { DEFAULT_DIR } from '../lib/worktree-paths.mjs';

export const START = '<!-- zero-friction:start -->';
export const END = '<!-- zero-friction:end -->';
const trim = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');

const PM = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lockb', 'bun'], ['bun.lock', 'bun'], ['package-lock.json', 'npm']];

// The commands agents should reach for in this project, from what it really has: the checks in the config,
// the workspace tool, package scripts, generators and the add-ons that are on. Replaces generic command lists
// such as the one RTK writes, so every agent (Claude, Codex, Cursor, Copilot) is guided by the same real commands.
export function commandLines(config, root) {
  const lines = [];
  const c = config.commands || {};
  const full = (c.fullCheck || []).map((x) => (typeof x === 'string' ? { name: 'full', run: x } : x)).filter((x) => x.run);
  if (full.length) lines.push(`- Checks before a PR: ${full.map((x) => `${x.name} \`${x.run}\``).join(', ')}.`);
  if ((c.affectedChecks || []).length || c.affectedTests) lines.push(`- Checks for what changed: ${[...(c.affectedChecks || []), c.affectedTests].filter(Boolean).map((x) => `\`${x}\``).join(', ')}.`);
  // Globs go in backticks: bare, a Markdown formatter reads their * as emphasis and rewrites them (**/*.ts → **/_.ts).
  const lint = Object.entries(c.lintFile || {}).map(([g, cmd]) => `\`${cmd}\` for \`${g}\``);
  if (lint.length) lines.push(`- Lint one file: ${lint.join('; ')}.`);
  if (root && fs.existsSync(path.join(root, 'nx.json'))) lines.push('- Workspace: Nx. Run tasks with `nx run <project>:<target>` or `nx affected -t <target>`; read a project\'s targets with `nx show project <name> --json`.');
  if (root && fs.existsSync(path.join(root, 'package.json'))) {
    let scripts = {};
    try { scripts = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {}; } catch {}
    const pm = (PM.find(([f]) => fs.existsSync(path.join(root, f))) || [null, 'npm'])[1];
    const names = Object.keys(scripts).filter((n) => !/^(pre|post)/.test(n)).slice(0, 12);
    if (names.length) lines.push(`- Package scripts (\`${pm} run <name>\`): ${names.join(', ')}.`);
  }
  for (const g of (config.generators || []).slice(0, 8)) lines.push(`- New ${g.name}: \`${g.command}\`${g.dryRun ? ` (preview with ${g.dryRun})` : ''}.`);
  if (root) {
    const cc = resolveCommits(root, config);
    if (cc.convention === 'conventional') {
      const scopes = scopesFor(config, cc);
      const enforced = [...cc.tools.filter((t) => t.roles.includes('lint')).map((t) => t.name), ...cc.hooks.map((h) => `${h.hook} hook`)];
      lines.push(`- Commits and PR titles: Conventional Commits (\`type(scope): subject\`${scopes.length ? `, scope one of ${scopes.slice(0, 10).join(', ')}${scopes.length > 10 ? ', …' : ''}` : ''})${enforced.length ? `, checked by ${enforced.join(' and ')}` : ''}. With squash merges the PR title is the commit the changelog reads.`);
    }
    if (cc.source === 'commits' && cc.tool) lines.push(`- Changelog: written by ${cc.tool} from the commits; do not edit CHANGELOG.md by hand${cc.settings.preview ? ` (preview: \`${cc.settings.preview}\`)` : ''}.`);
    else if (cc.source === 'files') lines.push(`- Changelog: one change file per user-facing change (${cc.tool === 'nx-version-plans' ? '`nx release plan`' : '`npx changeset`'}); do not edit CHANGELOG.md by hand.`);
  }
  const a = config.addons || {};
  if (a.codegraph?.enabled !== false && root && fs.existsSync(path.join(root, '.codegraph'))) lines.push('- Code questions: `codegraph explore "<symbol or question>"` before grep; the index is in `.codegraph/`.');
  if (a.rtk?.enabled) lines.push('- Shell output is compacted by RTK through a hook; run the commands above as written.');
  return lines.length ? `\n### Commands in this project\n\n${lines.join('\n')}\n` : '';
}

export function renderBlock(config, references = [], root = null) {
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
    .replace('{{commandLines}}', commandLines(config, root))
    .replace(/\{\{worktreeDir\}\}/g, trim(config.worktree?.dir || DEFAULT_DIR))
    .replace(/\{\{branchPrefix\}\}/g, config.worktree?.branchPrefix || '')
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

export const SHIM = path.join('.zero-friction', 'bin', 'zf.mjs');

// .zero-friction/bin/zf.mjs, the command the block names: it finds the installed plugin and runs a script, so
// Codex, Gemini CLI and a terminal reach the same scripts as Claude Code. Returns true when it was written.
export function writeShim(root) {
  const want = fs.readFileSync(path.join(PLUGIN_ROOT, 'scripts', 'setup', 'templates', 'zf.mjs'), 'utf8');
  const f = path.join(root, SHIM);
  if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === want) return false;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, want);
  return true;
}

// Claude Code reads AGENTS.md on its own only when the project has no CLAUDE.md. When one exists (codegraph, for one,
// creates .claude/CLAUDE.md), it gets an import line so Claude reads the same block as every other agent.
export function ensureImport(root) {
  const changed = [];
  for (const [rel, line] of [['CLAUDE.md', '@AGENTS.md'], [path.join('.claude', 'CLAUDE.md'), '@../AGENTS.md']]) {
    const f = path.join(root, rel);
    if (!fs.existsSync(f)) continue;
    const text = fs.readFileSync(f, 'utf8');
    if (/^@(\.\.\/)?AGENTS\.md\s*$/m.test(text)) continue;
    fs.writeFileSync(f, `${line}\n\n${text}`);
    changed.push(rel.split(path.sep).join('/'));
  }
  return changed;
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['dry-run']);
  const { root, config, configured } = loadConfig(flags.root || process.cwd());
  // The block names the config's folders and commands, and the shim is committed: in a project that was never set up
  // both would be guesses, so nothing is written there.
  if (!configured && !flags['dry-run']) { console.error('zero-friction is not set up in this project (no .zero-friction/config.json): setup writes the config first, then this block.'); process.exit(1); }
  const file = path.join(root, typeof flags.file === 'string' ? flags.file : 'AGENTS.md');
  const block = renderBlock(config, list(flags.reference), root);
  try {
    const next = placeBlock(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', block);
    if (!flags['dry-run']) {
      fs.writeFileSync(file, next);
      for (const f of ensureImport(root)) process.stderr.write(`added the AGENTS.md import to ${f}\n`);
      if (writeShim(root)) process.stderr.write(`wrote ${SHIM.split(path.sep).join('/')}\n`);
    }
    process.stdout.write(block);
  } catch (e) { console.error(e.message); process.exit(1); }
}
