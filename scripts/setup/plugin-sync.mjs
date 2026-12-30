#!/usr/bin/env node
// Brings Claude Code's install records of this plugin, for the main checkout and every worktree of the repository, to
// the newest version installed for any of them (installed_plugins.json in CLAUDE_CODE_PLUGIN_CACHE_DIR,
// $CLAUDE_CONFIG_DIR/plugins or ~/.claude/plugins).
//   - What a session loads (Claude Code 2.1.358 on Linux, tested 2026-12-30): a session in a worktree loads the main
//     checkout's project or local record, and the worktree's own record only when the main checkout has none. So a
//     main checkout behind a worktree keeps every session on the older version, and a restart does not help.
//   - The main checkout's record is updated with `claude plugin update <id> --scope <scope>` run there; only when the
//     CLI fails or leaves it behind (an older marketplace copy, offline) is the record pointed at the newest copy.
//   - A worktree's record cannot be updated by the CLI: run in the worktree, `update` answers for the main checkout's
//     record ("already at the latest version") and `install` says it is installed. So it is pointed at the newest copy
//     on disk, the same version, copy and commit, under a lock and through a temporary file, after a backup
//     (installed_plugins.json.zf-backup beside it).
//   - Records of folders inside the worktree folders that no longer exist are listed, and dropped with --prune.
// Run it in the environment whose Claude Code it fixes: in WSL for WSL's, in Windows for Windows'. Other plugins keep
// their versions (`wt.mjs plugins` aligns all of them to the main checkout's).
// Usage: plugin-sync.mjs [--apply] [--prune] [--plugin <name>] [--json]
//   Dry run by default: prints each record and what --apply would do.
// Exit: 0 every record on one version (after --apply, when it got there), 1 records out of step (dry run) or still out
// of step after --apply, 2 not in a git checkout or no install record file.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, PLUGIN_ROOT } from '../lib/config.mjs';
import { checkoutOf, mainCheckoutRoot, linkedWorktrees, worktreeDirs, normPath, samePath } from '../lib/worktree-paths.mjs';
import { installedFile, readInstalled, compareVersions, updateFromMain, adoptRecord, dropStaleInstalls } from '../lib/plugin-scope.mjs';

const records = (entry) => (Array.isArray(entry) ? entry : entry && typeof entry === 'object' ? [entry] : []);

function pluginName(root = PLUGIN_ROOT) {
  try { return JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8')).name || 'zero-friction'; } catch { return 'zero-friction'; }
}

// The newer of two records: by version, then by lastUpdated.
function newer(a, b) {
  if (!b) return a;
  const c = compareVersions(a.version, b.version);
  return c > 0 || (c === 0 && String(a.lastUpdated || '') > String(b.lastUpdated || '')) ? a : b;
}

// What the records say and what --apply would do: { rows, targets, gone }. `rows`: one per project or local record of
// `name` for `main` or one of `wts`: { id, scope, path, checkout ('main' or the worktree's folder name), version,
// installPath, copy (on disk), action ('ok', 'update' for the main checkout, 'point' for a worktree) }. `targets`:
// id -> the newest record whose copy is on disk. `gone`: [{ id, scope, path }] for records of folders inside `dirs`
// that are gone.
export function planSync(installed, { name, main, wts = [], dirs = [], platform = process.platform, exists = fs.existsSync } = {}) {
  const rows = []; const targets = {}; const gone = [];
  const inside = (p) => dirs.some((d) => normPath(p, platform).startsWith(normPath(d, platform) + '/'));
  for (const [id, entry] of Object.entries(installed?.plugins || {})) {
    if (id.split('@')[0] !== name) continue;
    for (const r of records(entry)) {
      if ((r.scope !== 'project' && r.scope !== 'local') || !r.projectPath) continue;
      const isMainRec = samePath(r.projectPath, main, platform);
      const wt = isMainRec ? null : wts.find((w) => samePath(r.projectPath, w, platform));
      if (!isMainRec && !wt) {
        if (inside(r.projectPath) && !exists(r.projectPath)) gone.push({ id, scope: r.scope, path: r.projectPath });
        continue;
      }
      const copy = !!r.installPath && exists(r.installPath);
      rows.push({ id, scope: r.scope, path: r.projectPath, checkout: isMainRec ? 'main' : path.basename(wt), version: r.version || '', installPath: r.installPath || '', copy, record: r });
      if (copy) targets[id] = newer(r, targets[id]);
    }
  }
  for (const row of rows) {
    const t = targets[row.id];
    const same = t && row.version === t.version && row.installPath === t.installPath;
    row.action = !t || same ? 'ok' : row.checkout === 'main' ? 'update' : 'point';
    row.to = row.action === 'ok' ? '' : t.version;
  }
  return { rows, targets, gone };
}

const outOfStep = (plan) => plan.rows.some((r) => r.action !== 'ok');

function table(plan, prune) {
  const lines = plan.rows.map((r) => `${r.id}  ${r.scope}  ${r.checkout}  ${r.version || '?'}${r.copy ? '' : ' (copy gone)'}  ${r.action === 'ok' ? 'ok' : r.action === 'update' ? `-> ${r.to} (claude plugin update)` : `-> ${r.to} (record pointed at the newest copy)`}\n  ${r.path}`);
  for (const g of plan.gone) lines.push(`${g.id}  ${g.scope}  folder gone  ${prune ? 'dropped' : 'kept (--prune drops it)'}\n  ${g.path}`);
  return lines.join('\n') || 'No project or local install of this plugin for this repository.';
}

// Runs the plan: the official update in the main checkout where it is behind, then the records the CLI cannot reach.
// `update`: (id, scope, cwd) -> { ok, output }, `claude plugin update` by default. Returns { before, after, steps }.
export function applySync(ctx, { file = installedFile(), update, prune = false, now = new Date() } = {}) {
  const { name, main, wts, dirs, platform = process.platform } = ctx;
  const plan = (installed) => planSync(installed, { name, main, wts, dirs, platform });
  const before = plan(readInstalled(path.dirname(file)));
  const steps = [];
  let backedUp = false;
  const backup = () => { if (!backedUp) { fs.copyFileSync(file, `${file}.zf-backup`); backedUp = true; } };
  const ids = [...new Set(before.rows.filter((r) => r.action === 'update').map((r) => r.id))];
  if (ids.length) {
    for (const u of updateFromMain(main, { ids, installed: readInstalled(path.dirname(file)), platform, ...(update ? { run: update } : {}) })) {
      steps.push({ step: 'claude plugin update', id: u.id, scope: u.scope, ok: u.ok, output: (u.output || '').split('\n').filter(Boolean).pop() || '' });
    }
  }
  // What the CLI left behind in the main checkout, and every worktree record, point at the newest copy.
  let mid = plan(readInstalled(path.dirname(file)));
  for (const r of mid.rows.filter((x) => x.action === 'update')) {
    backup();
    steps.push({ step: 'record pointed', id: r.id, scope: r.scope, path: r.path, from: r.version, to: r.to, ok: adoptRecord(r.id, r.scope, r.path, mid.targets[r.id], { file, platform, now }) });
  }
  mid = plan(readInstalled(path.dirname(file)));
  if (mid.rows.some((x) => x.action === 'point')) {
    backup();
    for (const r of mid.rows.filter((x) => x.action === 'point')) {
      steps.push({ step: 'record pointed', id: r.id, scope: r.scope, path: r.path, from: r.version, to: r.to, ok: adoptRecord(r.id, r.scope, r.path, mid.targets[r.id], { file, platform, now }) });
    }
  }
  if (prune && mid.gone.length) {
    backup();
    for (const d of dropStaleInstalls(dirs, { file, platform, ids: [name] })) steps.push({ step: 'dropped', id: d.id, path: d.path, ok: true });
  }
  return { before, after: plan(readInstalled(path.dirname(file))), steps, backup: backedUp ? `${file}.zf-backup` : null };
}

export function syncContext(cwd, { name = pluginName() } = {}) {
  const c = checkoutOf(cwd);
  if (!c) return null;
  const main = mainCheckoutRoot(c.top);
  let config = {};
  try { config = loadConfig(main).config || {}; } catch {}
  return { name, main, wts: linkedWorktrees(main), dirs: worktreeDirs(main, config) };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['apply', 'prune', 'json']);
  const ctx = syncContext(process.cwd(), typeof flags.plugin === 'string' ? { name: flags.plugin } : {});
  if (!ctx) { console.error('zero-friction: not inside a git checkout.'); process.exit(2); }
  const file = installedFile();
  if (!fs.existsSync(file)) { console.error(`zero-friction: no install record at ${file}.`); process.exit(2); }
  if (!flags.apply) {
    const plan = planSync(readInstalled(path.dirname(file)), ctx);
    if (flags.json) console.log(JSON.stringify({ file, ...ctx, rows: plan.rows.map(({ record, ...r }) => r), gone: plan.gone }, null, 2));
    else console.log(`${table(plan, false)}${outOfStep(plan) ? '\nRun again with --apply to bring them to one version, then restart the sessions open in these checkouts.' : ''}`);
    process.exit(outOfStep(plan) ? 1 : 0);
  }
  const r = applySync(ctx, { file, prune: !!flags.prune });
  if (flags.json) console.log(JSON.stringify({ file, backup: r.backup, steps: r.steps, rows: r.after.rows.map(({ record, ...x }) => x), gone: r.after.gone }, null, 2));
  else {
    for (const s of r.steps) console.log(s.step === 'claude plugin update' ? `claude plugin update ${s.id} --scope ${s.scope} in ${ctx.main}: ${s.ok ? s.output || 'done' : `failed: ${s.output}`}` : s.step === 'dropped' ? `dropped ${s.id} for ${s.path} (folder gone)` : `${s.id} (${s.scope}) ${s.path}: ${s.from || '?'} -> ${s.to}${s.ok ? '' : ' (could not write the record)'}`);
    console.log(table(r.after, !!flags.prune));
    if (r.backup) console.log(`Backup of the record before the change: ${r.backup}`);
    console.log(outOfStep(r.after) ? 'Still out of step: see the lines above.' : 'Restart the sessions open in these checkouts to load it.');
  }
  process.exit(outOfStep(r.after) ? 1 : 0);
}
