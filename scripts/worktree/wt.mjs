#!/usr/bin/env node
// One entry point for worktrees, for any agent (Claude Code, Codex, Gemini CLI) or a person: the same code the
// Claude Code WorktreeCreate and WorktreeRemove hooks run. Worktrees go in worktree.dir (.claude/worktrees by
// default; a folder outside the repository, such as ../worktrees/{repo}, works with every tool and with pickers
// that hide dot folders).
//
//   wt.mjs create <name> [--base <ref>]
//                                 creates <dir>/<name> on branch <branchPrefix><name>; prints only the path. --base
//                                 starts it from a branch or commit named on purpose instead of the usual order
//   wt.mjs path <name>            prints the path of an existing worktree (by folder name or branch)
//   wt.mjs list [--json]          the repository's worktrees: name, branch, slot and ports, changes, who made it
//   wt.mjs remove <name|path> [--discard] [--force]
//                                 removes a worktree with no uncommitted changes; keeps a branch with commits no other
//                                 branch or remote has. --discard throws away its uncommitted and staged changes
//                                 (listed first); --force only takes another tool's worktree
//   wt.mjs finish [<name|path>] [--all] [--dry-run]
//                                 removes a finished worktree and its local branch once nothing would be lost (clean,
//                                 no open plan, its work in its base, on another branch or on a remote); the one this
//                                 runs in is marked and goes at a session start an hour or more later. --all: every worktree whose
//                                 work already landed in its base; --dry-run says what would go and why the rest stays
//   wt.mjs move <name|path> [--to <folder>]
//                                 moves a worktree into worktree.dir (or --to), then installs the per-folder plugins
//                                 again, rebuilds the code graph there and carries Claude Code's trust of the folder
//   wt.mjs plugins [--update [<id,...>]]
//                                 gives every worktree the main checkout's plugin versions and drops the install
//                                 records of worktrees that are gone (session start does it too); --update first runs
//                                 claude plugin update from the main checkout, from any checkout, since the CLI run in
//                                 a worktree updates only the main checkout's record
//   wt.mjs setup [path] [--tool codex|gemini|...]
//                                 prepares a worktree another tool made (ports, .worktreeinclude, install, plugins,
//                                 code graph) without taking it over: the plugin never sweeps it
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, gitRoot } from '../lib/config.mjs';
import { git } from '../lib/run.mjs';
import { createWorktree, prepareWorktree, wantsIndex, buildIndex } from '../lib/worktree-create.mjs';
import { removeWorktree, readSlot, portsOf, writeSlot, syncWorktreePlugins, finishWorktree, lockedWorktrees } from '../lib/worktrees.mjs';
import { worktreesDir, mainCheckoutRoot, linkedWorktreeOf, isInside, samePath, listWorktreeEntries, DEFAULT_DIR } from '../lib/worktree-paths.mjs';
import { canonicalPath, repeatInstalls, dropInstalls, updateFromMain } from '../lib/plugin-scope.mjs';
import { moveTrust } from '../lib/claude-trust.mjs';

function context(cwd) {
  const root = gitRoot(cwd);
  if (!root) throw new Error(`Not a git repository: ${cwd}`);
  const main = mainCheckoutRoot(root);
  return { root, main, config: loadConfig(main).config };
}

// Every worktree of the repository, main checkout left out: [{ name, path, branch, locked, slot, ports, made }].
export function listWorktrees(cwd = process.cwd()) {
  const { main, config } = context(cwd);
  const dir = worktreesDir(main, config);
  return listWorktreeEntries(main).slice(1).map((e) => {
    const p = e.path;
    const slot = readSlot(p);
    const made = !slot ? 'unknown' : slot.external ? `external (${slot.external})` : slot.adopted ? 'adopted' : 'plugin';
    return {
      name: path.basename(p), path: p, branch: e.branch, exists: fs.existsSync(p),
      locked: !!e.locked, inDir: isInside(p, dir),
      slot: slot?.slot ?? null, ports: slot ? portsOf(slot.slot, config) : null, made,
    };
  });
}

// The linked worktree the command runs in (its top folder), or null in the main checkout or outside git.
const hereOf = (cwd) => linkedWorktreeOf(path.resolve(cwd));

// The worktree a name or path points at: an existing linked worktree folder, or the one whose folder name or
// branch (with worktree.branchPrefix) matches.
export function findWorktree(cwd, ref) {
  const all = listWorktrees(cwd);
  const asPath = path.resolve(cwd, ref);
  const byPath = all.find((w) => samePath(w.path, asPath) || (fs.existsSync(asPath) && samePath(w.path, canonicalPath(asPath))));
  if (byPath) return byPath;
  const { config } = context(cwd);
  const hits = all.filter((w) => w.name === ref || w.branch === ref || w.branch === `${config.worktree?.branchPrefix || ''}${ref}`);
  if (hits.length > 1) throw new Error(`"${ref}" matches several worktrees: ${hits.map((w) => w.path).join(', ')}; pass the path`);
  if (!hits.length) throw new Error(`No worktree named "${ref}" (wt.mjs list shows them)`);
  return hits[0];
}

export function removeByRef(cwd, ref, { force = false, discard = false } = {}) {
  const w = findWorktree(cwd, ref);
  if (w.made.startsWith('external') && !force) throw new Error(`${w.path} belongs to ${w.made.slice(10, -1)}; remove it there, or pass --force`);
  if (w.locked) throw new Error(`${w.path} is locked (Claude Code locks the worktree of a running agent or background session); when that work is done: git worktree unlock "${w.path}"`);
  // The folder a program runs in cannot be deleted on Windows, and the session in it would lose its files elsewhere.
  const here = hereOf(cwd);
  if (here && samePath(here, w.path)) throw new Error(`${w.path} is the worktree this command runs in; run remove from the main checkout or another folder, or use wt.mjs finish here, which marks it for a later session start`);
  return { path: w.path, ...removeWorktree(w.path, { discard }) };
}

// Finishes one worktree (named, or the one cwd is in) or, with all, every worktree whose work landed in its base.
// A named worktree may also be pushed, contained or empty: naming it says the work is done. Another tool's worktree
// needs force, as for remove.
export function finishByRef(cwd, ref, { all = false, dryRun = false, force = false } = {}) {
  const { main, config } = context(cwd);
  const locked = lockedWorktrees(main);
  const one = (w, allow) => w.made.startsWith('external') && !force
    ? { path: w.path, branch: w.branch, done: 'kept', reason: `belongs to ${w.made.slice(10, -1)}; pass --force` }
    : finishWorktree(main, w.path, config, { current: cwd, allow, locked: locked.has(w.path), dryRun });
  if (all) return listWorktrees(cwd).filter((w) => w.exists).map((w) => one(w, ['landed', 'contained']));
  const here = hereOf(cwd);
  const w = ref ? findWorktree(cwd, ref) : listWorktrees(cwd).find((x) => here && samePath(x.path, here));
  if (!w) throw new Error('Not inside a linked worktree; pass its name or path, or --all');
  return [one(w, ['landed', 'contained', 'pushed', 'empty'])];
}

const finishLine = (r) => `${path.basename(r.path)}${r.branch ? ` (${r.branch})` : ''}: ${r.done}${r.kind ? `, ${r.kind}${r.kind === 'landed' && r.base ? ` in ${r.base}` : ''}` : ''}${r.done === 'removed' && r.branch ? (r.branchDeleted ? ', branch deleted' : '') : ''}${r.reason ? ` (${r.reason})` : ''}`;

// Moves a worktree with git worktree move (git updates its own links both ways). The per-folder plugin installs
// and the code graph name the old folder, so they are done again in the new one.
export function moveWorktree(cwd, ref, { to } = {}) {
  const { main, config } = context(cwd);
  const w = findWorktree(cwd, ref);
  const target = path.resolve(main, to || path.join(worktreesDir(main, config), w.name));
  if (samePath(w.path, target)) return { from: w.path, to: target, moved: false, reason: 'already there' };
  if (fs.existsSync(target)) throw new Error(`${target} already exists`);
  if (w.locked) throw new Error(`${w.path} is locked (Claude Code locks the worktree of a running agent or background session); close that session, then: git worktree unlock "${w.path}"`);
  const inside = hereOf(cwd);
  if (inside && samePath(inside, w.path)) throw new Error('Run move from the main checkout or another folder, not from inside the worktree being moved');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try { git(['worktree', 'move', w.path, target], main); }
  catch (e) {
    const msg = (e.stderr || e.message || '').toString().trim().split('\n').pop();
    throw new Error(`git worktree move failed: ${msg}${/submodule/i.test(msg) ? ' (git cannot move a worktree with submodules: commit or push its work, remove it and create it again in the new folder)' : ''}`);
  }
  const now = canonicalPath(target);
  // A worktree made by hand gets its own ports now, like session start would give it.
  if (!readSlot(now)) writeSlot(main, now, config, { adopted: true });
  const plugins = config.worktree?.plugins !== false ? repeatInstalls(main, now) : [];
  // The old folder is gone, so its install records would list plugins for a path that no longer exists.
  const cleared = dropInstalls(w.path);
  // Claude Code's trust names the folder too; a trusted old folder stays trusted at the new path.
  let trust;
  try { trust = moveTrust(w.path, now); } catch (e) { trust = `not moved: ${e.message}`; }
  const indexed = wantsIndex(main, config) ? buildIndex(now) : null;
  return { from: w.path, to: now, moved: true, plugins: plugins.map((p) => ({ id: p.id, ok: p.ok })), cleared, trust, indexed };
}

// Prepares a worktree another tool made, from the worktree's own folder or a path to it.
export function setupWorktree(cwd, ref, { tool = 'other' } = {}) {
  const { main, config } = context(cwd);
  const wt = ref ? findWorktree(cwd, ref).path : linkedWorktreeOf(path.resolve(cwd));
  if (!wt) throw new Error('Not inside a linked worktree; pass its path or name');
  const own = readSlot(wt);
  // A worktree the plugin made stays the plugin's; any other one is marked as the tool's, so it is never swept.
  const external = own && !own.external && !own.adopted ? '' : tool;
  const r = prepareWorktree(main, canonicalPath(wt), config, { external });
  return { path: canonicalPath(wt), ...r, plugins: (r.plugins || []).map((p) => ({ id: p.id, ok: p.ok })) };
}

function print(flags, obj, text) { console.log(flags.json ? JSON.stringify(obj) : text); }

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'force', 'all', 'dry-run', 'discard']);
  const [cmd, ref] = _;
  const cwd = process.cwd();
  try {
    if (cmd === 'create' && ref) {
      const wt = createWorktree(ref, cwd, { base: typeof flags.base === 'string' ? flags.base : undefined });
      print(flags, { path: wt, ...readSlot(wt) }, wt);
    } else if (cmd === 'path' && ref) {
      print(flags, findWorktree(cwd, ref), findWorktree(cwd, ref).path);
    } else if (cmd === 'list') {
      const all = listWorktrees(cwd);
      const { main, config } = context(cwd);
      const where = `Worktree folder: ${worktreesDir(main, config)}${config.worktree?.dir ? '' : ` (default ${DEFAULT_DIR}; set worktree.dir to move it)`}`;
      print(flags, { dir: worktreesDir(main, config), worktrees: all }, [where, ...all.map((w) => `${w.name}  ${w.branch || '(detached)'}  ${w.slot != null ? `slot ${w.slot}` : 'no slot'}  ${w.made}${w.locked ? '  locked' : ''}${w.inDir ? '' : '  (outside the folder)'}\n  ${w.path}`)].join('\n'));
    } else if (cmd === 'remove' && ref) {
      const r = removeByRef(cwd, ref, { force: !!flags.force, discard: !!flags.discard });
      print(flags, r, r.removed ? `Removed ${r.path}.${r.discarded ? ` Threw away: ${r.discarded.join(', ')}.` : ''}${r.leftover ? ` Its folder stays: ${/ \(\w+\)$/.test(r.leftover) ? `could not delete ${r.leftover}` : `${r.leftover} is a real file, not a link`}.` : ''}${r.reason ? ` ${r.reason}` : ''}` : r.reason);
      if (!r.removed) process.exit(1);
    } else if (cmd === 'finish') {
      const rs = finishByRef(cwd, ref, { all: !!flags.all, dryRun: !!flags['dry-run'], force: !!flags.force });
      print(flags, rs, rs.length ? rs.map(finishLine).join('\n') : 'No worktrees.');
      if (!flags.all && rs.some((r) => r.done === 'kept')) process.exit(1);
    } else if (cmd === 'move' && ref) {
      const r = moveWorktree(cwd, ref, { to: typeof flags.to === 'string' ? flags.to : undefined });
      print(flags, r, r.moved ? `Moved ${r.from} to ${r.to}.${r.plugins.length ? ` Plugins installed again: ${r.plugins.map((p) => `${p.id}${p.ok ? '' : ' (failed)'}`).join(', ')}.` : ''}${r.indexed === false ? ' The code graph could not be rebuilt.' : ''}${r.cleared?.length ? ` Records of the old folder dropped: ${r.cleared.join(', ')}.` : ''}${r.trust === 'moved' ? ' Claude Code\'s trust moved with it.' : r.trust === 'not trusted' ? ' The old folder was not trusted in Claude Code, so the new one is not either; open it once in Claude Code to trust it.' : String(r.trust).startsWith('not moved') ? ` Claude Code's trust ${r.trust}.` : ''} Open sessions there from the new folder.` : `${r.from} is already there.`);
    } else if (cmd === 'plugins') {
      const { main, config } = context(cwd);
      const updated = flags.update ? updateFromMain(main, { ids: typeof flags.update === 'string' ? flags.update.split(',').map((x) => x.trim()).filter(Boolean) : [] }) : [];
      const r = { updated, ...syncWorktreePlugins(main, config) };
      print(flags, r, [
        ...updated.map((u) => `updated ${u.id} (${u.scope}) from ${main}: ${u.ok ? (u.output.split('\n').pop() || 'done') : `failed: ${u.output.split('\n').pop()}`}`),
        ...r.aligned.map((a) => `${a.id} (${a.scope}) in ${a.wt}: ${a.from || 'missing'} -> ${a.to}`),
        ...r.dropped.map((d) => `dropped ${d.id} for ${d.path} (folder gone)`),
      ].join('\n') || 'Every worktree has the main checkout\'s plugin versions.');
    } else if (cmd === 'setup') {
      const r = setupWorktree(cwd, ref, { tool: typeof flags.tool === 'string' ? flags.tool : 'other' });
      print(flags, r, `Prepared ${r.path}: slot ${r.slot} (${Object.entries(r.ports).filter(([k]) => k !== 'range').map(([k, v]) => `${k} ${v}`).join(', ')}).`);
    } else {
      console.error('Usage: wt.mjs create <name> [--base <ref>] | path <name> | list [--json] | remove <name|path> [--force] | finish [<name|path>] [--all] [--dry-run] | move <name|path> [--to <folder>] | plugins [--update [<id,...>]] | setup [path] [--tool <name>]');
      process.exit(2);
    }
  } catch (e) { console.error(`zero-friction: ${e.message}`); process.exit(1); }
}
