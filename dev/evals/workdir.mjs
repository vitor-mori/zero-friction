// Where EDD rounds, plugin snapshots and patches go while working on the plugin.
// One root, outside the repo and outside its parent folder, so nothing piles up beside the clone:
//   <work>/runs/<round>/        one round of cases (prepare, grade, report), with run.log
//   <work>/runs/LATEST          name of the newest round; grade, report and judge use it by default
//   <work>/snapshots/<name>/    a detached worktree of the plugin at a ref, to run cases against an older version
//   <work>/patches/             patches kept between sessions
// <work> is ZF_WORK_DIR, or <system temp>/zero-friction. Not inside the repo: Claude Code reads CLAUDE.md and
// .claude/ up the tree, so a case run inside the plugin repo would see the repo's own settings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function workRoot(env = process.env) {
  return path.resolve(env.ZF_WORK_DIR || path.join(os.tmpdir(), 'zero-friction'));
}

export function stamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

const safe = (s) => String(s).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');

// The round folder for a command.
// - explicit --out wins (absolute or relative to cwd);
// - --round <name> or --round latest picks an existing round (or names a new one);
// - commands that start a round (prepare, cli) get a new one; the others use LATEST.
export function roundDir({ out, round, label, starts, root = workRoot(), now = new Date() }) {
  const runs = path.join(root, 'runs');
  if (out) return path.resolve(out);
  const latestFile = path.join(runs, 'LATEST');
  const latest = fs.existsSync(latestFile) ? fs.readFileSync(latestFile, 'utf8').trim() : '';
  if (round === 'latest' || (!round && !starts)) {
    if (!latest) throw new Error(`No EDD round yet under ${runs}; run prepare first.`);
    return path.join(runs, latest);
  }
  const name = round ? safe(round) : `${stamp(now)}${label ? `-${safe(label)}` : ''}`;
  fs.mkdirSync(runs, { recursive: true });
  fs.writeFileSync(latestFile, name + '\n');
  return path.join(runs, name);
}

// A warning when an explicit --out sits next to the repo (the pile of edd*/ folders this layout replaces).
export function outWarning(out, repo) {
  if (!out) return '';
  const abs = path.resolve(out);
  const parent = path.dirname(path.resolve(repo));
  if (path.dirname(abs) === parent) return `warning: ${abs} sits next to the repo. Leave --out out to use ${path.join(workRoot(), 'runs')}, or set ZF_WORK_DIR.`;
  if (abs === path.resolve(repo) || abs.startsWith(path.resolve(repo) + path.sep)) return `warning: ${abs} is inside the plugin repo; cases there read the repo's CLAUDE.md and .claude/.`;
  return '';
}

// Rounds, newest first: only folders named by stamp() (date first), so other folders kept under runs/ are never listed or cleaned.
export function listRounds(root = workRoot()) {
  const runs = path.join(root, 'runs');
  if (!fs.existsSync(runs)) return [];
  return fs.readdirSync(runs, { withFileTypes: true }).filter((e) => e.isDirectory() && /^\d{4}-\d{2}-\d{2}-/.test(e.name)).map((e) => e.name).sort().reverse();
}

// Deletes all but the newest `keep` rounds. Returns the deleted names.
export function cleanRounds(keep, root = workRoot()) {
  const old = listRounds(root).slice(keep);
  for (const name of old) fs.rmSync(path.join(root, 'runs', name), { recursive: true, force: true });
  const latestFile = path.join(root, 'runs', 'LATEST');
  const left = listRounds(root);
  if (left.length) fs.writeFileSync(latestFile, left[0] + '\n'); else fs.rmSync(latestFile, { force: true });
  return old;
}
