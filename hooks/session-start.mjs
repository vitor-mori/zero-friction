#!/usr/bin/env node
// SessionStart: injects the base rules and the project's delivery state.
import fs from 'node:fs';
import path from 'node:path';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, out } from '../scripts/lib/hookio.mjs';
import { loadConfig, deliveriesDir, checkoutRoot, mainCheckoutRoot, PLUGIN_ROOT } from '../scripts/lib/config.mjs';
import { samePath } from '../scripts/lib/worktree-paths.mjs';
import { recordSessionStart } from '../scripts/lib/session-work.mjs';
import { listDeliveries, ageDays } from '../scripts/lib/delivery.mjs';
import { detectDocs } from '../scripts/docs/detect-docs.mjs';
import { sweepWorktrees, adoptWorktrees, syncWorktreePlugins, finishedWorktrees } from '../scripts/lib/worktrees.mjs';
import { exportOptions, OPTIONS } from '../scripts/lib/plugin-options.mjs';
import { pendingSummary } from '../scripts/memory/machine-memory.mjs';
import { listItems } from '../scripts/delivery/backlog.mjs';
import { siblingWork, describeSiblings } from '../scripts/lib/sibling-work.mjs';
import { outdatedPacks } from '../scripts/setup/install-stack-skills.mjs';

const LIMIT = 10000;

export function buildContext(cwd, now = Date.now(), env = process.env) {
  // An eval run that measures a skill alone (evals.coreRules false) sets ZF_CORE_RULES=off.
  const core = env.ZF_CORE_RULES === 'off' ? '' : fs.readFileSync(path.join(PLUGIN_ROOT, 'hooks', 'core.md'), 'utf8').trim();
  let loaded;
  try { loaded = loadConfig(cwd); }
  catch (e) { return `${core}\n\n## Project state\n\n- The project config is invalid: ${e.message}. Run checking-health.`; }
  const { root, configured, config } = loaded;
  const lines = [];
  if (!configured) {
    lines.push('- zero-friction is not set up in this project yet. When the person asks for setup, use the setting-up-projects skill. Until then, follow the base rules and keep docs where the project already keeps them.');
    const found = detectDocs(root).formats.filter((f) => f.format !== 'zero-friction');
    if (found.length) lines.push(`- Existing docs found: ${found.map((f) => f.format).join(', ')}. Setup offers to migrate them, keep them as reference or leave them alone.`);
  } else {
    const deliveries = listDeliveries(deliveriesDir(root, config));
    const staleDays = config.staleDeliveryDays ?? 3;
    if (deliveries.length) {
      lines.push(`- Open deliveries (read plan.md and the block files in ${config.paths.deliveries}/<id>/ before continuing one):`);
      for (const d of deliveries.slice(0, 15)) {
        const age = ageDays(d.mtime, now);
        const title = d.title.length > 100 ? `${d.title.slice(0, 99).trimEnd()}…` : d.title;
        const parts = [`${d.id} ${title}`, `${d.items.done}/${d.items.total} items`, `${age}d since last change`];
        if (age > staleDays) parts.push('STALE: ask whether to continue, close or drop it');
        if (d.pending.length) parts.push(`${d.pending.length} pending decision(s)`);
        lines.push(`  - ${parts.join(' · ')}`);
      }
      if (deliveries.length > 15) lines.push(`  - …and ${deliveries.length - 15} more (status.mjs lists all)`);
    }
    // In a linked worktree, plans left in the main checkout (made there before 0.26.0, when every plan lived in the
    // main checkout) are named once, so one that belongs to this worktree's work is moved here instead of recreated.
    const here = checkoutRoot(root);
    const main = path.resolve(mainCheckoutRoot(root));
    if (!samePath(here, main)) {
      const left = listDeliveries(path.join(main, '.zero-friction', 'deliveries'));
      if (left.length) lines.push(`- Plans in the main checkout ${main}, not in this worktree: ${left.slice(0, 10).map((d) => d.id).join(', ')}${left.length > 10 ? ', …' : ''}. A plan lives in the checkout where its work happens; if one of these is this worktree's work, move its folder to .zero-friction/deliveries/ here (ask the person first).`);
    }
    const planned = listItems(root, config).length;
    if (planned) lines.push(`- ${planned} item(s) planned for later in ${config.paths?.backlog || 'docs/backlog'} (not open work; backlog.mjs list).`);
    // Other checkouts on the same base with changes of their own: two deliveries from DEV-1006 that both edit nx.json
    // collide only when the second integrates, unless the session sees it first.
    try {
      const sib = siblingWork(root, config);
      const rows = describeSiblings(sib, { maxFiles: 5 });
      if (rows.length) {
        lines.push(`- Other work on ${sib.base}, not integrated yet (status.mjs lists it again with what this checkout shares). Before editing a file one of them changed, say so in the path line; a shared file (workspace config, a tool's tsconfig, a stack skill) gets one owner, and whoever integrates second rebases:`);
        for (const r of rows) lines.push(`  - ${r}`);
      }
    } catch {}
    // Stack skills copied from an older pack: their generic facts (versions, executors, migrations) may be behind the
    // plugin's, as a copy that still said "Nx 24.1" and "whether Nx adopts the new builder is not confirmed" was.
    try {
      const old = outdatedPacks(root);
      if (old.length) lines.push(`- Stack skills older than this plugin's packs: ${old.map((o) => o.skill).join(', ')}. For their generic part (versions, executors, migrations, commands) read the plugin's copy, ${path.join(PLUGIN_ROOT, 'stacks')}/<pack>/, and trust the installed packages over either copy; the project's "This project" section still holds. Offer once \`node "${path.join(PLUGIN_ROOT, 'scripts', 'setup', 'install-stack-skills.mjs')}" --update\` (it keeps "This project").`);
    } catch {}
    const other = detectDocs(root).formats.filter((f) => !['zero-friction'].includes(f.format) && !(config.docsKeptAsReference || []).includes(f.format));
    if (other.length) lines.push(`- Docs in another format appeared: ${other.map((f) => f.format).join(', ')}. Mention it once; checking-health covers it.`);
  }
  // A worktree that could not start from the remote (no network, an SSH key refused): the agent tells the person.
  try {
    const slot = JSON.parse(fs.readFileSync(path.join(root, '.zf-slot'), 'utf8'));
    if (slot.note) lines.push(`- This worktree did not start where the plugin wanted: ${slot.note}. Tell the person once, in one line, that the branch may sit on an old base (fix: reach the remote, then rebase on it).`);
  } catch {}
  // Notes agents saved about this project on this machine only: other machines and other agents never see them.
  try {
    const mem = pendingSummary(root);
    if (mem) lines.push(`- ${mem.notes} note(s) about this project live only on this machine (${mem.sources.join(', ')}). When the work touches them, or the person asks, offer promoting-machine-memory once to move the ones about the project into it.`);
  } catch {}
  const state = lines.length ? `\n\n## Project state\n\n${lines.join('\n')}` : '';
  let text = `${core}${state}`.trim();
  if (text.length > LIMIT) text = text.slice(0, LIMIT - 40) + '\n…(truncated; see status.mjs)';
  return text;
}

// Claude Code puts the plugin's folder in place of ${CLAUDE_PLUGIN_ROOT} in skills; Codex and Gemini CLI give the
// skill text as it is, and their shell has no such variable. So the session is told the folder.
export function clientNote(client, root = PLUGIN_ROOT) {
  if (!client || client === 'claude') return '';
  return `\n- In this ${client === 'gemini' ? 'Gemini CLI' : 'Codex'} session, \`\${CLAUDE_PLUGIN_ROOT}\` in the zero-friction skills is ${root}: write that folder in its place when you run their commands (the shell does not have the variable). In a project set up with zero-friction, \`node .zero-friction/bin/zf.mjs <folder>/<script>.mjs\` runs the same scripts.`;
}

if (isMain(import.meta.url)) {
  const input = readInput();
  const cwd = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  // Leftover clean worktrees from earlier sessions (Claude Code does not always call WorktreeRemove).
  let swept = [];
  let adopted = [];
  let plugins = { aligned: [], dropped: [] };
  let finished = [];
  try { const { root, configured, config } = loadConfig(cwd); if (configured) { recordSessionStart(root, input.session_id); swept = sweepWorktrees(root, Date.now(), 6, config, { current: cwd }); adopted = adoptWorktrees(root, config); plugins = syncWorktreePlugins(root, config); try { finished = finishedWorktrees(root, config); } catch {} } } catch {}
  let note = swept.length ? `\n- Removed ${swept.length} finished or leftover clean worktree(s): ${swept.join(', ')}.` : '';
  // Worktrees whose work is already in their base but are still on the disk (made by hand, adopted, recent, or the
  // one this session runs in): the work is not done until they go.
  if (finished.length) note += `\n- Worktrees whose work is already in their base, still on the disk: ${finished.slice(0, 8).map((w) => `${path.basename(w.path)} (in ${w.landedIn || w.base}${w.marked ? ', marked finished' : ''})`).join(', ')}${finished.length > 8 ? ', …' : ''}. Remove them with \`wt.mjs finish <name>\` (or \`--all\`), from another checkout for the one this session runs in, or tell the person why one stays.`;
  if (plugins.aligned.length) note += `\n- Set the plugins of ${[...new Set(plugins.aligned.map((a) => path.basename(a.wt)))].join(', ')} to the main checkout's versions (${[...new Set(plugins.aligned.map((a) => `${a.id.split('@')[0]} ${a.to}`))].join(', ')}). A session already open there loads them when it restarts.`;
  if (adopted.length) note += `\n- Reserved ports for ${adopted.length} worktree(s) made outside the plugin: ${adopted.map((a) => `${path.basename(a.path)} (slot ${a.slot})`).join(', ')}. They are never removed automatically.`;
  // Tokens from /plugin configure reach Bash only through CLAUDE_ENV_FILE. Names only, never values.
  try {
    const { exported, skipped } = exportOptions();
    const names = (keys) => keys.map((k) => OPTIONS.find((o) => o.key === k)).map((o) => `${o.label} (${o.env})`).join(', ');
    if (exported.length) note += `\n- Plugin options available to scripts: ${names(exported)}. Never print them.`;
    if (skipped.length) note += `\n- Plugin options not exported because they contain a quote or line break: ${names(skipped)}. Ask the person to set them again in /plugin configure.`;
  } catch {}
  note += clientNote(input.client);
  out({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: buildContext(cwd) + note } });
}
