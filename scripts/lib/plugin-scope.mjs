// Plugins installed with project or local scope are recorded by Claude Code per folder, by the exact path the
// install ran in (~/.claude/plugins/installed_plugins.json, projectPath). A worktree is another folder, so a plugin
// that the main checkout has installed this way is "enabled but not installed" there until it is installed again
// from inside the worktree. These helpers find those installs and repeat them for a new worktree.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export function pluginsRoot(env = process.env) {
  return env.CLAUDE_CODE_PLUGIN_CACHE_DIR || path.join(os.homedir(), '.claude', 'plugins');
}

export function readInstalled(root = pluginsRoot()) {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'installed_plugins.json'), 'utf8')); } catch { return null; }
}

// The folder as it is spelled on disk (letter case included on Windows and macOS), so the install record, the
// worktree path the hook prints and the session that opens it all use one spelling.
export function canonicalPath(p) {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
}

function norm(p, platform) {
  const s = path.resolve(String(p)).replace(/\\/g, '/').replace(/\/+$/, '');
  return platform === 'win32' || platform === 'darwin' ? s.toLowerCase() : s;
}

// Same folder, ignoring separators and, where the file system does, letter case.
export function samePath(a, b, platform = process.platform) {
  return !!a && !!b && norm(a, platform) === norm(b, platform);
}

function records(entry) { return Array.isArray(entry) ? entry : entry && typeof entry === 'object' ? [entry] : []; }

// [{ id, scope }] for each plugin installed with project or local scope for `root`, and not yet recorded with the
// exact spelling `wt` (the record has to match the folder the session opens).
export function installsToRepeat(installed, root, wt, platform = process.platform) {
  const out = [];
  for (const [id, entry] of Object.entries(installed?.plugins || {})) {
    const recs = records(entry);
    for (const scope of ['project', 'local']) {
      if (!recs.some((r) => r.scope === scope && samePath(r.projectPath, root, platform))) continue;
      if (recs.some((r) => r.scope === scope && r.projectPath === wt)) continue;
      out.push({ id, scope });
    }
  }
  return out;
}

function claudeInstall(id, scope, cwd) {
  const r = spawnSync('claude', ['plugin', 'install', id, '--scope', scope], { cwd, encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  return { ok: r.status === 0, output: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}` };
}

function claudeUpdate(id, scope, cwd) {
  const r = spawnSync('claude', ['plugin', 'update', id, '--scope', scope], { cwd, encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  return { ok: r.status === 0, output: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`.trim() };
}

// Updates, from the main checkout, each plugin it has with project or local scope (or only `ids`): `claude plugin
// update` run inside a worktree updates the main checkout's record and leaves the worktree's at the old version, so
// the update runs where the CLI looks, and the caller aligns the worktrees after. Returns [{ id, scope, ok, output }].
export function updateFromMain(root, { ids = [], installed = readInstalled(), run = claudeUpdate, platform = process.platform } = {}) {
  const out = [];
  for (const [id, entry] of Object.entries(installed?.plugins || {})) {
    if (ids.length && !ids.some((x) => id === x || id.split('@')[0] === x)) continue;
    for (const scope of ['project', 'local']) {
      if (!records(entry).some((r) => r.scope === scope && samePath(r.projectPath, root, platform))) continue;
      out.push({ id, scope, ...run(id, scope, root) });
    }
  }
  return out;
}

const installedFile = () => path.join(pluginsRoot(), 'installed_plugins.json');

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// A lock beside the record (a folder: mkdir is atomic everywhere), so worktrees created at the same time (a workflow
// starting several implementers) do not read the record together and each write back without the others' change.
// The holder writes its pid in the lock: a lock whose process is gone, or older than 10 seconds, is taken over. The
// wait is short (3 seconds) because session start writes the record several times inside its own time limit; after it
// the write goes on without the lock. Returns the release function, or null.
const alivePid = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
export function lockInstalled(file, { waitMs = 3000, staleMs = 10000 } = {}) {
  const lock = `${file}.zf-lock`;
  const end = Date.now() + waitMs;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      try { fs.writeFileSync(path.join(lock, 'pid'), String(process.pid)); } catch {}
      return () => { try { fs.rmSync(lock, { recursive: true, force: true }); } catch {} };
    } catch (e) {
      if (e.code !== 'EEXIST') return null;
      try {
        const pid = Number(fs.readFileSync(path.join(lock, 'pid'), 'utf8'));
        const old = Date.now() - fs.statSync(lock).mtimeMs > staleMs;
        if (old || (pid && pid !== process.pid && !alivePid(pid))) {
          // Taken over by renaming first, so two processes that both see it stale do not both end up holding it.
          const gone = `${lock}-gone-${process.pid}-${Date.now()}`;
          try { fs.renameSync(lock, gone); fs.rmSync(gone, { recursive: true, force: true }); } catch {}
          continue;
        }
      } catch {}
      if (Date.now() > end) return null;
      pause(25 + Math.floor(Math.random() * 50));
    }
  }
}

// Rewrites Claude Code's install record with `change` applied to a fresh read, under the lock and through a temporary
// file, so a record written meanwhile is kept and a reader never sees half a file. Windows refuses a rename while
// another process has the file open, so the rename is tried again for a few seconds. Never throws: a failure leaves the
// record as it was and returns false (the caller reports what it could not do), instead of failing the hook that
// creates the worktree and with it the agent.
function editInstalled(file, change) {
  const release = lockInstalled(file);
  const tmp = `${file}.zf-${process.pid}-${Date.now()}`;
  try {
    let data;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return false; }
    if (!change(data)) return false;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, file); return true; } catch (e) {
        if (i >= 40 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
        pause(50 + Math.floor(Math.random() * 50));
      }
    }
  } catch { try { fs.rmSync(tmp, { force: true }); } catch {} return false; }
  finally { if (release) release(); }
}

// The main checkout's record of a plugin for one scope, when its installed copy is still on disk.
function sourceRecord(installed, id, scope, root, platform) {
  return records(installed?.plugins?.[id]).find((r) => r.scope === scope && samePath(r.projectPath, root, platform) && r.installPath && fs.existsSync(r.installPath)) || null;
}

// True when the main checkout's record of a plugin names a copy on disk that is no longer there.
function missingCopy(installed, id, scope, root, platform) {
  return records(installed?.plugins?.[id]).some((r) => r.scope === scope && samePath(r.projectPath, root, platform) && r.installPath && !fs.existsSync(r.installPath));
}

// Installs, from inside `wt`, each plugin that `root` has with project or local scope, at the same version: the
// main checkout's record is copied with the worktree's folder, pointing at the copy already on disk (no download, and
// no newer version than the main checkout's, as `claude plugin install` would fetch). When that copy is gone it installs
// nothing and says to reinstall in the main checkout first. Only a record that names no copy (an old format) falls
// back to `claude plugin install`; the committed .claude/settings.json is then put back byte for byte if rewritten.
// Returns [{ id, scope, ok, output, version? }]; a failure leaves the worktree usable and says how to finish by hand.
export function repeatInstalls(root, wt, { installed = readInstalled(), file = installedFile(), run = claudeInstall, log = (s) => process.stderr.write(s), now = new Date(), platform = process.platform } = {}) {
  const todo = installsToRepeat(installed, root, wt, platform);
  if (!todo.length) return [];
  const settings = path.join(wt, '.claude', 'settings.json');
  const before = fs.existsSync(settings) ? fs.readFileSync(settings) : null;
  const done = [];
  for (const { id, scope } of todo) {
    const src = sourceRecord(installed, id, scope, root, platform);
    if (src) {
      const rec = { ...src, projectPath: wt, installedAt: now.toISOString(), lastUpdated: now.toISOString() };
      const ok = editInstalled(file, (data) => {
        data.plugins ||= {};
        const list = records(data.plugins[id]);
        if (list.some((r) => r.scope === scope && r.projectPath === wt)) return false;
        data.plugins[id] = [...list, rec];
        return true;
      });
      done.push({ id, scope, ok: ok || records(readInstalled(path.dirname(file))?.plugins?.[id]).some((r) => r.scope === scope && r.projectPath === wt), version: src.version, output: '' });
    } else if (missingCopy(installed, id, scope, root, platform)) {
      // `claude plugin install` would fetch the newest version. A plugin that keeps data shared by every checkout
      // (context-mode's context.db) migrates it, and the main checkout's older copy then refuses it. So the worktree
      // gets nothing until the main checkout has its copy again.
      done.push({ id, scope, ok: false, missing: true, output: '' });
    } else done.push({ id, scope, ...run(id, scope, wt) });
  }
  if (before && !before.equals(fs.existsSync(settings) ? fs.readFileSync(settings) : Buffer.alloc(0))) fs.writeFileSync(settings, before);
  for (const d of done) {
    if (d.ok) log(`zero-friction: installed ${d.id}${d.version ? ` ${d.version}` : ''} (${d.scope} scope) for ${wt}.\n`);
    else if (d.missing) log(`zero-friction: not installed ${d.id} for ${wt}: the main checkout's copy of it is gone, and a fresh install could bring a newer version than the main checkout's. Run claude plugin install ${d.id} --scope ${d.scope} in ${root} first, then the same in the worktree, so both get one version.\n`);
    else log(`zero-friction: could not install ${d.id} for ${wt}; in that folder run: claude plugin install ${d.id} --scope ${d.scope}\n`);
  }
  return done;
}

// Drops the install records of a folder that is gone (a removed worktree), so Claude Code's list does not keep a
// plugin "installed" for a path that no longer exists. Returns the ids dropped. The plugins' copies stay: other
// folders use them.
export function dropInstalls(wt, { file = installedFile(), platform = process.platform } = {}) {
  const dropped = [];
  editInstalled(file, (data) => {
    for (const [id, entry] of Object.entries(data.plugins || {})) {
      const list = records(entry);
      const keep = list.filter((r) => !((r.scope === 'project' || r.scope === 'local') && samePath(r.projectPath, wt, platform)));
      if (keep.length === list.length) continue;
      dropped.push(id);
      if (keep.length) data.plugins[id] = Array.isArray(entry) ? keep : keep[0];
      else delete data.plugins[id];
    }
    return dropped.length > 0;
  });
  return dropped;
}

// Brings each worktree's per-folder install records to the main checkout's: the same version and copy on disk for
// every plugin the main checkout has with project or local scope. `claude plugin update` run inside a worktree can
// answer "already at the latest version" (it compares with the newest install anywhere) and leave the worktree's
// record behind, and an update in the main checkout never reaches the worktrees. Only records whose main copy is still
// on disk are copied. Returns [{ wt, id, scope, from, to }] for each record added or changed.
export function alignInstalls(root, wts, { file = installedFile(), platform = process.platform, now = new Date() } = {}) {
  const changed = [];
  editInstalled(file, (data) => {
    for (const [id, entry] of Object.entries(data.plugins || {})) {
      let list = records(entry);
      for (const scope of ['project', 'local']) {
        // The record spelled like the folder on disk wins over a duplicate in another letter case.
        const mains = list.filter((r) => r.scope === scope && samePath(r.projectPath, root, platform) && r.installPath && fs.existsSync(r.installPath));
        const main = mains.find((r) => r.projectPath === root) || mains.sort((x, y) => String(y.lastUpdated || '').localeCompare(String(x.lastUpdated || '')))[0];
        if (!main) continue;
        for (const wt of wts) {
          if (samePath(wt, root, platform)) continue;
          const i = list.findIndex((r) => r.scope === scope && samePath(r.projectPath, wt, platform));
          const had = i >= 0 ? list[i] : null;
          if (had && had.version === main.version && had.installPath === main.installPath) continue;
          const rec = { ...main, projectPath: had ? had.projectPath : wt, installedAt: had?.installedAt || now.toISOString(), lastUpdated: now.toISOString() };
          list = had ? list.map((r, j) => (j === i ? rec : r)) : [...list, rec];
          changed.push({ wt, id, scope, from: had?.version || null, to: main.version || null });
        }
      }
      if (changed.some((c) => c.id === id)) data.plugins[id] = list;
    }
    return changed.length > 0;
  });
  return changed;
}

// Drops project and local records of folders that no longer exist inside `dirs` (the worktree folders), left by a
// worktree removed or moved before the plugin cleaned up after itself. Folders elsewhere are never touched: a record
// for a path that is not there may be a drive not mounted now. Returns [{ id, path }].
export function dropStaleInstalls(dirs, { file = installedFile(), platform = process.platform, exists = fs.existsSync } = {}) {
  const dropped = [];
  const inside = (p) => dirs.some((d) => norm(p, platform).startsWith(norm(d, platform) + '/'));
  editInstalled(file, (data) => {
    for (const [id, entry] of Object.entries(data.plugins || {})) {
      const list = records(entry);
      const keep = list.filter((r) => {
        const stale = (r.scope === 'project' || r.scope === 'local') && r.projectPath && inside(r.projectPath) && !exists(r.projectPath);
        if (stale) dropped.push({ id, path: r.projectPath });
        return !stale;
      });
      if (keep.length === list.length) continue;
      if (keep.length) data.plugins[id] = Array.isArray(entry) ? keep : keep[0];
      else delete data.plugins[id];
    }
    return dropped.length > 0;
  });
  return dropped;
}

// Drops records of `folders` spelled in another letter case than the folder on disk, when a record spelled like the
// disk exists for the same plugin and scope (Windows and macOS only; elsewhere the case is part of the path).
// Claude Code matches the session's folder by its exact spelling, so the other one is a leftover. Returns [{ id, path }].
export function dropMisspelledInstalls(folders, { file = installedFile(), platform = process.platform, spell = canonicalPath } = {}) {
  if (platform !== 'win32' && platform !== 'darwin') return [];
  const dropped = [];
  const disk = folders.map((f) => spell(f));
  editInstalled(file, (data) => {
    for (const [id, entry] of Object.entries(data.plugins || {})) {
      const list = records(entry);
      const keep = list.filter((r) => {
        if (r.scope !== 'project' && r.scope !== 'local') return true;
        const d = disk.find((x) => samePath(x, r.projectPath, platform));
        if (!d || r.projectPath === d || !list.some((o) => o !== r && o.scope === r.scope && o.projectPath === d)) return true;
        dropped.push({ id, path: r.projectPath });
        return false;
      });
      if (keep.length !== list.length) data.plugins[id] = Array.isArray(entry) ? keep : keep[0];
    }
    return dropped.length > 0;
  });
  return dropped;
}
