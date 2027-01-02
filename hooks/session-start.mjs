#!/usr/bin/env node
// SessionStart: injects the base rules and the project's delivery state.
// Each part of the state is read on its own: a part that throws loses its line, never the base rules. The text stays
// under Claude Code's 10,000-character limit for additionalContext (over it, the session gets a file path and a
// 2,000-character preview), with the state lines cut first and the base rules never cut.
import fs from 'node:fs';
import path from 'node:path';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, out, sweepState, readCore, appendEnvLines } from '../scripts/lib/hookio.mjs';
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
import { outdatedPacks, updateStackSkills, mirrorSkills, skillsHome, asWritten } from '../scripts/setup/install-stack-skills.mjs';
import { spawnSync } from 'node:child_process';
import { hookState, hookScript } from '../scripts/commits/git-hook.mjs';
import { resolve as commitConvention } from '../scripts/commits/commit-convention/resolve.mjs';
import { isWsl, windowsDrive, wslDistro } from '../scripts/lib/platform.mjs';
import { blockDrift } from '../scripts/setup/agents-block.mjs';

// Claude Code's limit is 10,000 characters; the rest is room for what other text the session start adds.
export const LIMIT = 9000;

// Runs one part of the session start; a part that throws is left out and named on stderr, the rest still runs.
// With a `deadline` (epoch ms) a part that would start after it is skipped and its name added to `late`.
function partOf(name, fn, { deadline, late } = {}) {
  if (deadline && Date.now() > deadline) { late?.push(name); return undefined; }
  try { return fn(); } catch (e) { process.stderr.write(`zero-friction: session start skipped ${name}: ${String(e?.message || e).split('\n')[0]}\n`); return undefined; }
}

export { readCore };

const part = (name, fn) => partOf(name, fn);

// The base rules, then the state lines that fit, then the lines that must always reach the session (`keep`, such as
// where the plugin is for Codex and Gemini CLI). State lines are dropped from the end until the text fits.
export function fit(core, lines, keep = '', limit = LIMIT) {
  const build = (ls, cut) => {
    const body = ls.length || cut ? `\n\n## Project state\n\n${ls.join('\n')}${cut ? `\n- …${cut} more line(s) left out for length (status.mjs lists the deliveries)` : ''}` : '';
    return `${core}${body}${keep}`.trim();
  };
  let n = lines.length;
  let text = build(lines, 0);
  while (text.length > limit && n > 0) { n -= 1; text = build(lines.slice(0, n), lines.length - n); }
  return text;
}

// One line when the session runs in WSL on a repository under /mnt/<drive>/ (checking-health has the detail).
export function wslLine(root, opts = {}) {
  const drive = windowsDrive(root);
  return drive && isWsl(opts) ? `- WSL with the repository on Windows drive ${drive.toUpperCase()}: (${root}): slow file access, watchers miss changes. Tell the person once; the fix is a clone inside the distro (~/dev).` : '';
}

// In WSL with an empty WSL_DISTRO_NAME (a session started by systemd, such as Remote Control), the commands the agent
// runs itself through Bash lack the name too, and VS Code's `code`, which Nx's daemon calls, then opens an empty window
// on Windows each time. The plugin's own commands get it from withWslDistro; the agent's shell gets it from the env
// file Claude Code sources before each Bash command. Returns the name written, or ''.
export function exportWslDistro(env = process.env, envFile = env.CLAUDE_ENV_FILE, { wsl = isWsl({ env }), distro = () => wslDistro(env) } = {}) {
  if (!envFile || !wsl || env.WSL_DISTRO_NAME) return '';
  const name = distro();
  if (!/^[\w.-]+$/.test(name || '')) return '';
  appendEnvLines(envFile, [`export WSL_DISTRO_NAME='${name}'`]);
  return name;
}

// Whether git can bring a folder back as it is now: tracked, and with no change of its own (staged or not).
export function restorable(root, rel, { run = (args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 5000 }) } = {}) {
  const tracked = run(['ls-files', '--', rel]);
  if (!tracked || tracked.error || tracked.status !== 0 || !String(tracked.stdout).trim()) return false;
  const status = run(['status', '--porcelain', '--', rel]);
  return !!status && !status.error && status.status === 0 && !String(status.stdout).trim();
}

// Stack skills copied from an older pack: in the main checkout, the ones whose plugin part is still as the plugin
// wrote it (asWritten: the project never edited it) and that git can bring back are updated (and their mirrors
// refreshed); the others are left, to be offered. In a linked worktree none is updated, so a delivery's worktree gets
// no change it did not make. Returns { updated: [{ skill, pack, kept }], left: [{ skill, pack }], worktree }.
export function refreshStackSkills(root, { config, old = outdatedPacks(root, { config }), update = updateStackSkills, mirror = mirrorSkills, canRestore = restorable, unedited = asWritten, linked = !samePath(checkoutRoot(root), path.resolve(mainCheckoutRoot(root))) } = {}) {
  if (!old.length) return { updated: [], left: [] };
  if (linked) return { updated: [], left: old, worktree: true };
  const home = skillsHome(root, config);
  const safe = old.filter((o) => unedited(path.join(root, home, o.skill)) === true && canRestore(root, `${home}/${o.skill}`));
  const updated = safe.length ? update(root, { skills: safe.map((o) => o.skill), config }) : [];
  if (updated.length) { try { mirror(root); } catch {} }
  return { updated, left: old.filter((o) => !updated.some((u) => u.skill === o.skill)) };
}

// A hooks manager the repository uses (husky, lefthook, pre-commit, simple-git-hooks), or ''. With one, the project
// decides what its git hooks run, even before the manager is installed in a fresh clone.
export function hooksManager(root) {
  const has = (rel) => fs.existsSync(path.join(root, rel));
  if (has('.husky')) return 'husky';
  if (['lefthook.yml', 'lefthook.yaml', '.lefthook.yml', '.lefthook.yaml', 'lefthook.json', 'lefthook.toml'].some(has)) return 'lefthook';
  if (has('.pre-commit-config.yaml')) return 'pre-commit';
  let pkg = {};
  try { pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch {}
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  for (const name of ['husky', 'lefthook', 'simple-git-hooks', 'yorkie', 'ghooks', 'pre-commit']) if (pkg[name] || deps[name]) return name;
  return '';
}

// The commit-msg hook goes in at setup, so a fresh clone or a cloud session had none and hand-made commits were not
// checked. With the Conventional Commits convention, no hooks folder or manager of the project's own and no commit-msg
// hook yet, it is installed here (the same script git-hook.mjs install writes). Returns the file written, or ''.
export function installCommitHook(root, config, { state = hookState, manager = hooksManager, convention = () => commitConvention(root, config).convention } = {}) {
  const st = state(root);
  if (!st.dir || !st.installable || st.exists || manager(root)) return '';
  if (convention() !== 'conventional') return '';
  fs.mkdirSync(st.dir, { recursive: true });
  fs.writeFileSync(st.file, hookScript(), { mode: 0o755 });
  return st.file;
}

// The base rules for the session in `cwd`: the whole of core.md only in a project set up with zero-friction (its
// .zero-friction/config.json). Elsewhere nothing: the state lines say in one line that setup comes first.
export function coreFor(cwd, env = process.env) {
  let configured = false;
  try { configured = loadConfig(cwd).configured; } catch { configured = true; }
  return configured ? readCore(env) : '';
}

// The project state as lines, each part on its own. `budgetMs` bounds the reading (hooks.json gives the whole hook 15
// seconds): a part that would start after it is left out, and one line names what was left out.
// With `upkeep` false (after /compact or /clear: the session's startup already did it) nothing is changed on the
// disk: stack skills are only named, never updated.
export function stateLines(cwd, now = Date.now(), { budgetMs = 4000, started = Date.now(), upkeep = true } = {}) {
  let loaded;
  try { loaded = loadConfig(cwd); }
  catch (e) { return [`- The project config is invalid: ${e.message}. Run checking-health.`]; }
  const { root, configured, config } = loaded;
  const lines = [];
  const late = [];
  const timed = { deadline: started + budgetMs, late };
  const part = (name, fn) => partOf(name, fn, timed);
  part('wsl', () => { const l = wslLine(root); if (l) lines.push(l); });
  if (!configured) {
    lines.push('- zero-friction is installed but not set up in this project: its base rules and gates start after setup (the setting-up-projects skill, when the person asks). Until then, keep docs where the project already keeps them.');
    part('docs detection', () => {
      const found = detectDocs(root).formats.filter((f) => f.format !== 'zero-friction');
      if (found.length) lines.push(`- Existing docs found: ${found.map((f) => f.format).join(', ')}. Setup offers to migrate them, keep them as reference or leave them alone.`);
    });
  } else {
    part('open deliveries', () => {
      const deliveries = listDeliveries(deliveriesDir(root, config));
      const staleDays = config.staleDeliveryDays ?? 3;
      if (!deliveries.length) return;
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
    });
    // In a linked worktree, plans left in the main checkout (made there before 0.26.0, when every plan lived in the
    // main checkout) are named once, so one that belongs to this worktree's work is moved here instead of recreated.
    part('plans in the main checkout', () => {
      const here = checkoutRoot(root);
      const main = path.resolve(mainCheckoutRoot(root));
      if (samePath(here, main)) return;
      const left = listDeliveries(path.join(main, '.zero-friction', 'deliveries'));
      if (left.length) lines.push(`- Plans in the main checkout ${main}, not in this worktree: ${left.slice(0, 10).map((d) => d.id).join(', ')}${left.length > 10 ? ', …' : ''}. A plan lives in the checkout where its work happens; if one of these is this worktree's work, move its folder to .zero-friction/deliveries/ here (ask the person first).`);
    });
    part('backlog', () => {
      const planned = listItems(root, config).length;
      if (planned) lines.push(`- ${planned} item(s) planned for later in ${config.paths?.backlog || 'docs/backlog'} (not open work; backlog.mjs list).`);
    });
    // Other checkouts on the same base with changes of their own: two deliveries from ACME-100 that both edit nx.json
    // collide only when the second integrates, unless the session sees it first.
    part('sibling work', () => {
      const sib = siblingWork(root, config);
      const rows = describeSiblings(sib, { maxFiles: 5 });
      if (!rows.length) return;
      lines.push(`- Other work on ${sib.base}, not integrated yet (status.mjs lists it again with what this checkout shares). Before editing a file one of them changed, say so in the path line; a shared file (workspace config, a tool's tsconfig, a stack skill) gets one owner, and whoever integrates second rebases:`);
      for (const r of rows) lines.push(`  - ${r}`);
    });
    // Stack skills copied from an older pack: their generic facts (versions, executors, migrations) may be behind the
    // plugin's, as a copy that still said "Nx 24.1" and "whether Nx adopts the new builder is not confirmed" was.
    // The update keeps "This project" and the files the project added, and a skill the project never edited, committed
    // with no changes of its own, comes back with git, so it runs without asking; any other is left to the person.
    part('stack skill versions', () => {
      const { updated, left, worktree } = refreshStackSkills(root, { config, ...(upkeep ? {} : { canRestore: () => false }) });
      const home = skillsHome(root, config);
      if (updated.length) lines.push(`- Updated stack skill(s) ${updated.map((u) => u.skill).join(', ')} to this plugin's packs; their "This project" section and the project's own files in them were kept. The change is uncommitted in ${home}/: commit it on its own (or with this work), or undo it with \`git checkout -- ${updated.map((u) => `${home}/${u.skill}`).join(' ')}\`. Tell the person in one line.`);
      if (left.length) lines.push(`- Stack skills older than this plugin's packs: ${left.map((o) => o.skill).join(', ')}. For their generic part (versions, executors, migrations, commands) read the plugin's copy, ${path.join(PLUGIN_ROOT, 'stacks')}/<pack>/, and trust the installed packages over either copy; the project's "This project" section still holds. ${worktree ? 'This is a linked worktree, where they are not updated (the main checkout\'s session does it): offer it in the main checkout' : 'They were not updated because the project changed their generic part, their marker predates the record of what the plugin wrote, or git could not bring them back (not committed, or changed since): offer once'} \`node "${path.join(PLUGIN_ROOT, 'scripts', 'setup', 'install-stack-skills.mjs')}" --update\` (it keeps "This project").`);
    });
    // The AGENTS.md block is rendered from the config; a command added to the config later (a fullCheck entry) left
    // the block without it and nothing said so. A project that keeps no block is left alone.
    part('agents block', () => {
      const d = blockDrift(root, config);
      if (d && !/has no zero-friction block/.test(d.line)) lines.push(`- ${d.line} Do it once and say so in one line.`);
    });
    part('docs detection', () => {
      const other = detectDocs(root).formats.filter((f) => !['zero-friction'].includes(f.format) && !(config.docsKeptAsReference || []).includes(f.format));
      if (other.length) lines.push(`- Docs in another format appeared: ${other.map((f) => f.format).join(', ')}. Mention it once; checking-health covers it.`);
    });
  }
  // A worktree that could not start from the remote (no network, an SSH key refused): the agent tells the person.
  part('worktree start note', () => {
    let slot;
    try { slot = JSON.parse(fs.readFileSync(path.join(root, '.zf-slot'), 'utf8')); } catch { return; }
    if (slot.note) lines.push(`- This worktree did not start where the plugin wanted: ${slot.note}. Tell the person once, in one line, that the branch may sit on an old base (fix: reach the remote, then rebase on it).`);
  });
  // Notes agents saved about this project on this machine only: other machines and other agents never see them.
  part('machine memory', () => {
    const mem = pendingSummary(root);
    if (mem) lines.push(`- ${mem.notes} note(s) about this project live only on this machine (${mem.sources.join(', ')}). When the work touches them, or the person asks, offer promoting-machine-memory once to move the ones about the project into it.`);
  });
  if (late.length) lines.push(`- Session start ran out of time before: ${late.join(', ')} (status.mjs and checking-health read them).`);
  return lines;
}

// Project dependencies that run tests in a real browser (Playwright, Vitest's browser mode, WebdriverIO and others).
const BROWSER_TEST_DEPS = ['playwright', '@playwright/test', '@vitest/browser', '@vitest/browser-playwright', '@vitest/browser-webdriverio', 'webdriverio', '@web/test-runner', 'cypress'];

// In a cloud session (CLAUDE_CODE_REMOTE), a project whose tests run in a browser, with no browser on this machine:
// the proxy often refuses Playwright's download, so the agent learns at the start that those tests run only in CI
// instead of trying to install one again and again. Looks only at files (`cached`: Playwright's browsers cache;
// `onPath`: Chrome or Chromium on PATH), never starts one. Returns the line, or ''.
export function cloudBrowserLine(root, { env = process.env, cached = () => false, onPath = () => false } = {}) {
  if (env.CLAUDE_CODE_REMOTE !== 'true') return '';
  let pkg = {};
  try { pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { return ''; }
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  if (!BROWSER_TEST_DEPS.some((d) => deps[d])) return '';
  if (cached()) return '';
  if (['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome'].some((b) => onPath(b))) return '';
  return '- Browser tests can\'t run in this cloud session (no browser here, and the proxy usually refuses the download); they run in CI, so push early and read CI\'s result instead of installing one.';
}

// `state`: the state lines when they were read already (the hook reads them before the worktree upkeep).
export function buildContext(cwd, now = Date.now(), env = process.env, extra = [], keep = '', state = undefined) {
  const lines = state === undefined ? part('project state', () => stateLines(cwd, now)) : state;
  return fit(coreFor(cwd, env), [...(lines || []), ...extra], keep);
}

// Claude Code puts the plugin's folder in place of ${CLAUDE_PLUGIN_ROOT} in skills; Codex and Gemini CLI give the
// skill text as it is, and their shell has no such variable. So the session is told the folder.
export function clientNote(client, root = PLUGIN_ROOT) {
  if (!client || client === 'claude') return '';
  return `\n- In this ${client === 'gemini' ? 'Gemini CLI' : 'Codex'} session, \`\${CLAUDE_PLUGIN_ROOT}\` in the zero-friction skills is ${root}: write that folder in its place when you run their commands (the shell does not have the variable). In a project set up with zero-friction, \`node .zero-friction/bin/zf.mjs <folder>/<script>.mjs\` runs the same scripts.`;
}

// The worktree upkeep (sweep, adopt, plugin versions, finished ones) runs only while the hook has time: hooks.json
// gives it 15 seconds, and a part that would start after `budgetMs` is left for the next session start. The sweep and
// the list of finished worktrees also stop between worktrees once the time is up (one slow removal once ran past the
// limit), and say so in `skipped`.
// Without `started`, the budget counts from after the session start record (HEAD and one `git status`).
export function worktreeUpkeep(cwd, sessionId, { budgetMs = 8000, steps, started } = {}) {
  const res = { swept: [], adopted: [], plugins: { aligned: [], dropped: [] }, finished: [], skipped: [] };
  let loaded;
  try { loaded = loadConfig(cwd); } catch { return res; }
  const { root, configured, config } = loaded;
  if (!configured) return res;
  part('session start record', () => recordSessionStart(root, sessionId));
  const deadline = (started ?? Date.now()) + budgetMs;
  const list = steps || [
    ['swept', 'sweep', () => sweepWorktrees(root, Date.now(), 6, config, { current: cwd, deadline })],
    ['adopted', 'adopt', () => adoptWorktrees(root, config)],
    ['plugins', 'plugin versions', () => syncWorktreePlugins(root, config)],
    ['finished', 'finished worktrees', () => finishedWorktrees(root, config, { deadline })],
  ];
  for (const [field, name, fn] of list) {
    if (Date.now() > deadline) { res.skipped.push(name); continue; }
    const v = part(name, fn);
    if (v !== undefined && v !== null) res[field] = v;
    if (Date.now() > deadline && ['swept', 'finished'].includes(field)) res.skipped.push(`${name} (the rest of the worktrees)`);
  }
  return res;
}

if (isMain(import.meta.url)) {
  const started = Date.now();
  const input = readInput();
  const cwd = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  // After /compact or /clear the session goes on where its startup already did the upkeep: only the context comes
  // back (base rules and state lines), with no sweep, adoption, plugin sync, stack skill update or hook install.
  if (['compact', 'clear'].includes(input.source)) {
    const state = part('project state', () => stateLines(cwd, started, { started, budgetMs: 4000, upkeep: false }));
    // /clear starts a new session id: its start is recorded (the exit gate counts changes from it); after /compact
    // the record is there already and this only reads it.
    part('session start record', () => { const l = loadConfig(cwd); if (l.configured) recordSessionStart(l.root, input.session_id); });
    out({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: buildContext(cwd, started, process.env, [], clientNote(input.client), state || []) } });
    process.exit(0);
  }
  // The project state is read first, so the upkeep below has only what is left of the hook's time and a slow one
  // costs its own notes, never the base rules or the state.
  const state = part('project state', () => stateLines(cwd, started, { started, budgetMs: 4000 }));
  part('old hook records', () => sweepState(14));
  // Leftover clean worktrees from earlier sessions (Claude Code does not always call WorktreeRemove).
  const { swept, adopted, plugins, finished, skipped } = worktreeUpkeep(cwd, input.session_id, { started, budgetMs: 8000 });
  const notes = [];
  if (swept.length) notes.push(`- Removed ${swept.length} finished or leftover clean worktree(s): ${swept.join(', ')}.`);
  // Worktrees whose work is already in their base but are still on the disk (made by hand, adopted, recent, or the
  // one this session runs in): the work is not done until they go.
  if (finished.length) notes.push(`- Worktrees whose work is already in their base, still on the disk: ${finished.slice(0, 8).map((w) => `${path.basename(w.path)} (in ${w.landedIn || w.base}${w.marked ? ', marked finished' : ''})`).join(', ')}${finished.length > 8 ? ', …' : ''}. Remove them with \`wt.mjs finish <name>\` (or \`--all\`), from another checkout for the one this session runs in, or tell the person why one stays.`);
  if (plugins.aligned?.length) notes.push(`- Set the plugins of ${[...new Set(plugins.aligned.map((a) => path.basename(a.wt)))].join(', ')} to the main checkout's versions (${[...new Set(plugins.aligned.map((a) => `${a.id.split('@')[0]} ${a.to}`))].join(', ')}). A session already open there loads them when it restarts.`);
  if (adopted.length) notes.push(`- Reserved ports for ${adopted.length} worktree(s) made outside the plugin: ${adopted.map((a) => `${path.basename(a.path)} (slot ${a.slot})`).join(', ')}. They are never removed automatically.`);
  if (skipped.length) notes.push(`- Worktree upkeep left for the next session start (time ran out): ${skipped.join(', ')}.`);
  part('wsl distro', () => exportWslDistro());
  // Only while the hook has time (hooks.json gives it 15 seconds): the convention is read from the history.
  part('commit-msg hook', () => {
    if (Date.now() - started > 11000) return;
    const l = loadConfig(cwd);
    if (!l.configured) return;
    const file = installCommitHook(l.root, l.config);
    if (file) notes.push(`- Installed the commit-msg hook that checks messages against Conventional Commits (${file}; this clone had none). \`git-hook.mjs remove\` takes it out. Mention it once.`);
  });
  // Tokens from /plugin configure: kept for the REST scripts in a file only this user reads, and in the environment of
  // Bash only for a connection through the REST API (lib/plugin-options.mjs). Names only, never values.
  part('plugin options', () => {
    let project = null;
    try { const l = loadConfig(cwd); if (l.configured) project = l.config; } catch {}
    const { exported, stored, skipped: bad } = exportOptions(process.env, process.env.CLAUDE_ENV_FILE, { config: project });
    const names = (keys) => keys.map((k) => OPTIONS.find((o) => o.key === k)).map((o) => `${o.label} (${o.env})`).join(', ');
    if (exported.length) notes.push(`- Plugin options available to scripts: ${names(exported)}. Never print them.`);
    const fileOnly = stored.filter((k) => !exported.includes(k) && !bad.includes(k));
    if (fileOnly.length) notes.push(`- Plugin options kept for the plugin's REST scripts only, not in the shell: ${names(fileOnly)}.`);
    if (bad.length) notes.push(`- Plugin options not exported because they contain a quote or line break: ${names(bad)}. Ask the person to set them again in /plugin configure.`);
  });
  if (process.env.CLAUDE_CODE_REMOTE === 'true') {
    try {
      const [{ cachedChromiums }, { browsersPath }, { findOnPath }] = await Promise.all([import('../scripts/lib/evidence.mjs'), import('../scripts/evidence/check-recorder.mjs'), import('../scripts/lib/run.mjs')]);
      const line = cloudBrowserLine(loadConfig(cwd).root, { cached: () => { const d = browsersPath(); return !!d && cachedChromiums(d).length > 0; }, onPath: (b) => !!findOnPath(b) });
      if (line) notes.push(line);
    } catch (e) { process.stderr.write(`zero-friction: session start skipped browser check: ${String(e?.message || e).split('\n')[0]}\n`); }
  }
  out({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: buildContext(cwd, started, process.env, notes, clientNote(input.client), state || []) } });
}
