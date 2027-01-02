// A read-only agent's work in a scratch folder: the reviewer reproduces a finding in a copy (git init, a commit, a
// plugin script run on it) and could not, because every write command was refused wherever it ran. A command goes
// through when each of its commands either only reads, or runs in a scratch folder (the system temp, or a folder
// named tmp, temp or scratch outside every checkout) and names no path outside one. Anything the guard cannot be
// sure of (a variable, a substitution, a cd it cannot follow, a script that names a checkout) keeps it refused.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathKey } from '../../scripts/lib/hookio.mjs';
import { PLUGIN_ROOT } from '../../scripts/lib/config.mjs';
import { segmentFolders, commandWords, realTarget, SED_WRITES } from './edit-shell.mjs';
import { pluginScripts, unquoted } from './command-parts.mjs';
import { outsideAll, namesFolder } from './scratch.mjs';

// The system's temporary folders, as spelled and with links followed (/tmp on macOS is /private/tmp).
export function tempRoots(env = process.env, platform = process.platform) {
  const dirs = [os.tmpdir(), env.TMPDIR, env.TEMP, env.TMP, platform === 'win32' ? '' : '/tmp'].filter(Boolean);
  const out = new Set();
  for (const d of dirs) { out.add(path.resolve(d)); try { out.add(fs.realpathSync(d)); } catch {} }
  return [...out];
}

const under = (abs, d) => { const a = pathKey(abs); const k = pathKey(d); return a === k || a.startsWith(k.endsWith(path.sep) ? k : k + path.sep); };

// A folder or file where a read-only agent may write: outside every checkout and every exempt folder (the plugin,
// ~/.claude), and in the system temp or under a folder named tmp, temp, scratch or scratchpad.
export function scratchPlace(abs, { checkouts = [], exempt = [], temps = tempRoots() } = {}) {
  if (!abs || !outsideAll(abs, checkouts) || exempt.some((d) => under(abs, d))) return false;
  if (temps.some((d) => under(abs, d))) return true;
  return path.resolve(abs).split(path.sep).some((seg) => /^(\.?tmp|temp|scratch|scratchpad)$/i.test(seg));
}

// Commands that reach past the machine (a push, a publish, a request) or change the user's own setup: never from a
// read-only agent, scratch folder or not.
const OUTWARD = [
  /\bgit\b[^;&|]*\s(push|send-email|request-pull|send-pack|receive-pack)\b/,
  /(^|[\s;&|(])(gh|glab|curl|wget|scp|ssh|sftp|ftp|sudo|doas|claude|codex|gemini)(\s|$)/,
  // rsync to or from another machine, or through a program of its choosing (a local copy is judged like cp below).
  /(^|[\s;&|(])rsync\s[^;&|\n]*(\s(-e|--rsh|--rsync-path|--daemon|--connect-program)\b|\s-[a-zA-Z]*e[a-zA-Z]*(\s|$)|\s[^\s/:]+:|::|rsync:\/\/)/,
  /\b(npm|pnpm|yarn|bun)\s+(publish|unpublish|login|logout|adduser|deprecate|dist-tag|owner|token|config|link)\b/,
  /\bnx\s+release\b/,
  /(^|\s)(--global|--system|-g)(\s|$)/,
];
// The plugin's scripts a read-only agent may run on a copy in a scratch folder: they act on the project of the folder
// they run in. Scripts that push, reach a tracker or a host, start servers, change the user's setup or make
// worktrees elsewhere (their folder may be set outside the temp) stay refused.
const SCRATCH_SCRIPTS = {
  checks: true, commits: true, docs: true, reuse: true,
  delivery: ['init-delivery', 'close-plan', 'ready', 'records', 'status', 'published', 'backlog', 'merge-block-states', 'strip-deliveries'],
  config: ['config'],
};
const scratchScript = ({ folder, name, rest }) => {
  const ok = SCRATCH_SCRIPTS[folder];
  return (ok === true || (Array.isArray(ok) && ok.includes(name))) && !/(^|\s)--user\b/.test(rest);
};

// Heredoc bodies taken out of the command (their text is checked on its own). Null when a body the shell expands
// (unquoted delimiter) holds a variable or a substitution.
function withoutHeredocs(cmd) {
  const bodies = [];
  let bad = false;
  const text = cmd.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n([\s\S]*?)\n\s*\2(?=\n|$)/g, (_, q, tag, rest, body) => {
    if (!q && /[$`]/.test(body)) bad = true;
    bodies.push(body);
    return `<<HEREDOC ${rest}`;
  });
  return bad ? null : { text, bodies };
}

// A redirection word: { target } for a file, { fd } for a duplication (2>&1), null for no redirection.
const REDIRECT = /^(?:\d*|&)(>>?|<<?|>&|<&|&>>?)(.*)$/;

// The path-like values of a word: the word, a flag's value after =, a short flag's attached value (-o/tmp/x).
function pathValues(w) {
  const out = [];
  if (w.startsWith('-')) {
    if (w.includes('=')) out.push(w.slice(w.indexOf('=') + 1));
    else if (/^-[A-Za-z]+[/~]/.test(w)) out.push(w.replace(/^-[A-Za-z]+/, ''));
    return out;
  }
  if (/^\w+=/.test(w)) return [w.slice(w.indexOf('=') + 1)];
  return [w];
}
const pathish = (v) => v.includes('/') || v.includes('\\') || v === '.' || v === '..' || v.startsWith('~');
const SYSTEM_BIN = /^\/(usr\/(local\/)?)?s?bin\//;
const INTERPRETERS = /^(node|python3?|bash|sh|zsh|dash|perl|ruby|deno|bun|tsx|ts-node)$/;

// The first 200 kB of a file, or null.
function readHead(file) {
  try { const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(200000); const n = fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd); return buf.subarray(0, n).toString('utf8'); } catch { return null; }
}

// What makes a scratch script (or code fed through a heredoc) one whose paths the guard cannot follow: it moves to
// another folder, builds paths from the environment or the home folder, or climbs out of its own folder.
// Known limit: a path built by joining strings ('/home/us' + 'er/project') or read from a file or an argument's text
// still gets past namesFolder; the script also runs only where a cd the guard followed put it, and its git commands
// meet the repository check below only through the folder it runs in. So a scratch node script that spawns git with a
// `cwd` it builds at run time (a copied worktree whose `.git` file points at the real repository) is not seen: the
// guard reads the script's text, not the paths it computes.
export const SCRIPT_RISK = /\bchdir\b|process\.env|\bCLAUDE_PROJECT_DIR\b|\bos\.environ\b|\bgetenv\b|\bhomedir\b|expanduser|\$HOME\b|\.\.[\\/]|['"`]\.\.['"`]/;
const SCRIPT_EXT = /\.(mjs|cjs|js|ts|mts|cts|py)$/i;

// git settings that run nothing and point nowhere: the only ones a read-only agent may set, by -c or by git config.
// Any other (alias.*, core.pager, core.hooksPath, core.fsmonitor, filter.*, include.path, *.command ...) can make a
// later git command run a program or reach another folder.
export const SAFE_GIT_KEY = /^(user\.(name|email)|init\.defaultbranch|(commit|tag)\.gpgsign|core\.(autocrlf|quotepath|filemode|ignorecase|safecrlf)|color\.[\w.-]+|advice\.[\w-]+|diff\.(noprefix|renames|algorithm|mnemonicprefix)|merge\.conflictstyle|pull\.rebase|safe\.directory|protocol\.file\.allow)$/i;
const GIT_VALUE_OPT = /^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env|--super-prefix|--list-cmds)$/;
// The git settings a command's words set: { write } when it changes a repository's config, { unsafe } (a reason) when a
// setting is not SAFE_GIT_KEY or git is pointed at another program or config. `tokens` are the words of one command.
export function gitSettings(tokens) {
  const out = { write: false, unsafe: null };
  for (let i = 0; i < tokens.length; i++) {
    if (path.basename(tokens[i]) !== 'git') continue;
    let j = i + 1;
    for (; j < tokens.length && tokens[j].startsWith('-'); j++) {
      const t = tokens[j];
      if (/^--(exec-path|config-env)\b/.test(t)) out.unsafe = `git ${t.split('=')[0]} points git at other programs`;
      if (!GIT_VALUE_OPT.test(t)) continue;
      j++;
      if (t === '-c' && !SAFE_GIT_KEY.test(String(tokens[j] || '').split('=')[0])) out.unsafe = `\`git -c ${String(tokens[j] || '').split('=')[0]}\` sets a git setting that can run programs`;
    }
    if (tokens[j] !== 'config') continue;
    const rest = tokens.slice(j + 1);
    const flags = rest.filter((t) => t.startsWith('-'));
    const args = rest.filter((t) => !t.startsWith('-'));
    if (flags.some((t) => /^(--get|--get-all|--get-regexp|--get-urlmatch|--list|-l|--get-color|--get-colorbool)$/.test(t)) || ['get', 'list'].includes(args[0])) continue;
    if (flags.some((t) => /^(-f|--file|--blob|-e|--edit|--rename-section|--remove-section|--includes)$/.test(t) || /^--file=/.test(t)) || ['edit', 'rename-section', 'remove-section'].includes(args[0])) {
      out.write = true; out.unsafe = '`git config` on another file or whole sections'; continue;
    }
    const sub = ['set', 'unset'].includes(args[0]);
    const key = sub ? args[1] : args[0];
    const sets = sub || args.length >= 2 || flags.some((t) => /^(--add|--unset|--unset-all|--replace-all)$/.test(t));
    if (!sets) continue;
    out.write = true;
    if (!SAFE_GIT_KEY.test(String(key || ''))) out.unsafe = `\`git config ${key || ''}\` sets a git setting that can run programs`;
  }
  return out;
}

// git environment that moves the repository or the config somewhere else, spelled in the command.
const GIT_ENV_WORD = /(^|[\s;&|(])(export\s+|env\s+)?GIT_[A-Z_0-9]+=|--(git-dir|work-tree)\b/;
// Set in the environment the agent runs in (its own settings, such as GIT_CONFIG_COUNT, are the machine's and stay).
const GIT_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY'];

// Programs that only change the files they are given and run nothing else: in a copy whose repository lives
// elsewhere they change the copy's files only. Any other writing command (git, a script, a package manager that may
// run git hooks) goes through the repository check.
const FILE_TOOLS = /^(rm|rmdir|mkdir|touch|cp|mv|rsync|chmod|tee|truncate|sed|patch|unlink|shred)$/;
// Words that run the command after them (env, exec, nohup, time ...): the program is the word they run, so a shell or
// a script behind one is judged as itself. env's and nice's own options, and timeout's duration, are skipped.
const WRAPPERS = /^(env|exec|command|builtin|nohup|time|nice|ionice|stdbuf|timeout|chronic)$/;
// Programs a read-only agent never runs in its scratch work: links it does not need (and a link or a hard link into a
// checkout makes a later write land there), commands whose targets come from their input (xargs, parallel), find's
// actions, and a shell given a script or a heredoc (its own cd and variables the guard cannot follow).
const NEVER = /^(ln|link|xargs|parallel|find|mount|bindfs)$/;
const EXTRACTS = /^(unzip|cpio|7z|7za|7zr|bsdtar|ditto)$/;
const GLOB = /[*?[]|\{[^}]*(,|\.\.)/;
const hasGitPart = (abs) => abs.split(/[\\/]/).includes('.git');

// The repository folders git would use from `abs`: the git dir and common dir of the nearest `.git` (a folder, or a
// file whose gitdir: line points elsewhere, as in a linked worktree or a copy of one) or bare repository at or above
// the nearest existing folder, and what `git rev-parse` says there. Empty when no repository holds it.
const repoCache = new Map();
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
export function repoDirs(abs) {
  let e = abs;
  while (!fs.existsSync(e)) { const up = path.dirname(e); if (up === e) break; e = up; }
  try { if (!fs.statSync(e).isDirectory()) e = path.dirname(e); } catch {}
  if (repoCache.has(e)) return repoCache.get(e);
  const out = [];
  const common = (gd) => { try { const c = fs.readFileSync(path.join(gd, 'commondir'), 'utf8').trim(); if (c) out.push(realTarget(gd, c)); } catch {} };
  const bare = (d) => { try { return fs.statSync(path.join(d, 'HEAD')).isFile() && fs.statSync(path.join(d, 'objects')).isDirectory() && fs.statSync(path.join(d, 'refs')).isDirectory(); } catch { return false; } };
  for (let l = e; ;) {
    const dot = path.join(l, '.git');
    let st = null;
    try { st = fs.statSync(dot); } catch { try { st = fs.lstatSync(dot); } catch {} }
    if (st) {
      let gd = realTarget('/', dot);
      if (st.isFile()) { const m = (readHead(dot) || '').match(/^gitdir:\s*(.+?)\s*$/m); if (m) gd = realTarget(l, m[1]); }
      out.push(gd); common(gd);
      break;
    }
    if (bare(l)) { out.push(l); common(l); break; }
    const up = path.dirname(l);
    if (up === l) break;
    l = up;
  }
  const r = spawnSync('git', ['-c', 'core.fsmonitor=false', 'rev-parse', '--absolute-git-dir', '--git-common-dir'], { cwd: e, encoding: 'utf8', timeout: 3000, env: cleanEnv(), stdio: ['ignore', 'pipe', 'ignore'] });
  if (r.status === 0) for (const line of String(r.stdout).split('\n').map((x) => x.trim()).filter(Boolean)) out.push(realTarget(e, line));
  repoCache.set(e, out);
  return out;
}

// Whether a folder holds a `.git` (folder or file) within a few levels, links not followed; true as well when it is
// too big to look through.
function holdsGit(dir, maxEntries = 5000, maxDepth = 6) {
  const queue = [[dir, 0]]; let seen = 0;
  while (queue.length) {
    const [d, depth] = queue.shift();
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (ent.name === '.git') return true;
      if (++seen > maxEntries) return true;
      if (ent.isDirectory() && !ent.isSymbolicLink() && depth < maxDepth) queue.push([path.join(d, ent.name), depth + 1]);
    }
  }
  return false;
}

// Whether `cmd`, refused as a write for a read-only agent, only writes in scratch folders. `isRead(segment, dir)`
// says whether one command alone only reads (readOnlyWrite without this rule). `checkouts` are the checkouts to keep;
// `exempt` the plugin and the agents' own folders.
//
// git, the plugin's scripts and any other program that may run git (a script, a package manager and its hooks) run
// only where the repository git would use has its git dir and common dir in the system temp, outside every checkout:
// a copy of a worktree made with cp keeps a `.git` file that points at the real repository, and a commit there moved
// the real branch. A folder that does not exist yet is judged by the nearest one that does, and a folder an earlier
// part of the same command filled by copying a folder that holds a `.git` (or from outside the scratch folders, or by
// extracting an archive) is refused to them outright. `git clone` makes a repository of its own and is the way to copy.
export function scratchWork(cmd, cwd, { checkouts = [], exempt = [], isRead = () => false, temps = tempRoots() } = {}) {
  const roots = [PLUGIN_ROOT, process.env.CLAUDE_PLUGIN_ROOT].filter(Boolean);
  const c0 = String(cmd || '').replace(/\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT\b/g, process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT);
  const h = withoutHeredocs(c0);
  if (!h || !checkouts.length) return false;
  if (GIT_ENV.some((k) => process.env[k])) return false;
  const keep = [...new Set([...checkouts, ...checkouts.map((d) => { try { return fs.realpathSync(d); } catch { return d; } })])];
  const guarded = [...keep, ...exempt];
  if (h.bodies.some((b) => namesFolder(b, guarded))) return false;
  const u = unquoted(h.text);
  if (OUTWARD.some((rx) => rx.test(u)) || GIT_ENV_WORD.test(u)) return false;
  if (!pluginScripts(h.text, cwd).every(scratchScript)) return false;
  const place = (abs) => scratchPlace(abs, { checkouts: keep, exempt, temps });
  const inTemp = (abs) => place(abs) && temps.some((d) => under(abs, d));
  const pluginScript = (abs) => roots.some((r) => under(abs, path.join(r, 'scripts'))) && /\.mjs$/.test(abs);
  const repoOk = (abs) => repoDirs(abs).every(inTemp);
  // Paths earlier parts of the command wrote (a script there is checked as the heredoc that wrote it, or refused),
  // those that heredocs wrote, and folders that may hold a `.git` pointing elsewhere (see above).
  const written = []; const heredocFiles = []; const tainted = [];
  const bodiesSafe = h.bodies.every((b) => !SCRIPT_RISK.test(b));
  // A script the command runs: the plugin's own, or a scratch one that names no checkout and whose paths the guard can
  // follow; one written earlier in the same command is judged by the heredoc that wrote it.
  const scriptOk = (abs) => {
    if (pluginScript(abs)) return true;
    if (!place(abs) || GLOB.test(abs)) return false;
    if (written.some((w) => under(abs, w))) return heredocFiles.some((w) => pathKey(w) === pathKey(abs)) && bodiesSafe;
    const text = readHead(abs);
    return text !== null && !namesFolder(text, guarded) && !SCRIPT_RISK.test(text);
  };
  for (const { text, dir, cd } of segmentFolders(h.text, cwd)) {
    if (cd || !text.trim()) continue;
    const words = commandWords(text);
    if (words.some((x) => x.unknown)) return false;
    // Redirections: each target a scratch file or /dev/null, wherever the command runs.
    const redirects = [];
    const bare = [];
    for (let i = 0; i < words.length; i++) {
      const x = words[i];
      const r = !x.quoted && x.w !== '<<HEREDOC' && x.w.match(REDIRECT);
      if (r) {
        let target = r[2]; let quoted = false;
        if (!target && words[i + 1]) { i++; target = words[i].w; quoted = !!words[i].quoted; }
        if (r[1].startsWith('<') || /^&?\d+$|^-$/.test(target)) continue;
        if (!quoted && GLOB.test(target)) return false;
        redirects.push(target);
        continue;
      }
      bare.push(x);
    }
    const redirectAbs = [];
    for (const t of redirects) {
      if (t === '/dev/null') continue;
      if (dir === null && !path.isAbsolute(t)) return false;
      const abs = realTarget(dir ?? '/', t);
      if (!place(abs) || hasGitPart(abs)) return false;
      redirectAbs.push(abs);
    }
    written.push(...redirectAbs);
    if (bare.some((x) => !x.quoted && x.w === '<<HEREDOC')) heredocFiles.push(...redirectAbs);
    let k = bare.findIndex((x) => x.quoted || !/^\w+=/.test(x.w));
    while (k >= 0 && !bare[k].quoted && WRAPPERS.test(bare[k].w)) {
      const wrapper = bare[k].w;
      k++;
      while (k < bare.length && !bare[k].quoted && (bare[k].w.startsWith('-') || /^\w+=/.test(bare[k].w))) k += /^-(u|n|S|s|k)$/.test(bare[k].w) ? 2 : 1;
      if (wrapper === 'timeout' && k < bare.length) k++;
    }
    if (k >= bare.length) k = -1;
    const program = k >= 0 ? bare[k].w : '';
    const name = path.basename(program);
    const interp = INTERPRETERS.test(name);
    const fed = bare.some((x) => !x.quoted && x.w === '<<HEREDOC');
    // A command alone that only reads runs anywhere (code fed to an interpreter through a heredoc never counts, nor
    // a script that is not there yet or that an earlier part of the command wrote: the read check could not see it).
    const bareText = redirects.length ? bare.map((x) => (x.quoted ? `"${x.w.replace(/["\\$`]/g, '\\$&')}"` : x.w)).join(' ') : text;
    const runFile = interp ? bare.slice(k + 1).find((x) => x.quoted || !x.w.startsWith('-')) : (/[\\/]/.test(program) ? bare[k] : null);
    const unseen = runFile && (() => { const abs = realTarget(dir ?? cwd, runFile.w); return !fs.existsSync(abs) || written.some((w) => under(abs, w)); })();
    if (!(interp && fed) && !unseen && isRead(bareText, dir ?? cwd)) continue;
    // A command that writes: in a scratch folder (git only in the system temp, where no other repository can hold
    // it), with every path it names in one; what cp or git clone copies from only reads.
    if (dir === null || !place(realTarget(dir, '.'))) return false;
    const folder = realTarget(dir, '.');
    if (k < 0) continue;
    if (NEVER.test(name) || /^(bash|sh|zsh|dash|ksh|mksh|fish|source|\.)$/.test(name) || WRAPPERS.test(name)) return false;
    const args = bare.slice(k + 1);
    if (name === 'git' && !inTemp(folder)) return false;
    if (name === 'git' && gitSettings(words.map((x) => x.w)).unsafe) return false;
    if (name === 'cp' && args.some((x) => !x.quoted && (/^-[a-zA-Z]*[ls]/.test(x.w) || /^--(link|symbolic-link)$/.test(x.w)))) return false;
    if (name === 'sed' && args.some((x) => SED_WRITES.test(x.w))) return false;
    const sources = new Set();
    // rsync: hard links into another tree are links into a checkout; --remove-source-files and --delete change more than
    // the destination, so then the sources count as written too.
    if (name === 'rsync' && args.some((x) => !x.quoted && /^--(link-dest|copy-dest|compare-dest)\b/.test(x.w))) return false;
    const rsyncMoves = name === 'rsync' && args.some((x) => !x.quoted && /^--(remove-source-files|remove-sent-files|delete)/.test(x.w));
    if (name === 'cp' || name === 'mv' || name === 'rsync') {
      const ops = args.filter((x) => x.quoted || !x.w.startsWith('-'));
      const t = args.findIndex((x) => /^(-t|--target-directory)/.test(x.w));
      const dest = t >= 0 ? (args[t].w.includes('=') ? args[t].w.split('=')[1] : args[t + 1]?.w) : ops[ops.length - 1]?.w;
      const srcs = (t >= 0 ? ops.filter((x) => x !== args[t + 1]) : ops.slice(0, -1));
      if (name === 'cp' || (name === 'rsync' && !rsyncMoves)) srcs.forEach((x) => sources.add(x));
      // A copy that may carry a `.git` pointing elsewhere marks where it lands.
      const linked = (x) => {
        if (!x.quoted && GLOB.test(x.w)) return true;
        const abs = realTarget(dir, x.w);
        if (hasGitPart(abs) || tainted.some((d) => under(abs, d))) return true;
        let st = null; try { st = fs.statSync(abs); } catch { return !place(abs); }
        if (!st.isDirectory()) return false;
        return !place(abs) || holdsGit(abs);
      };
      if (dest && srcs.some(linked)) tainted.push(realTarget(dir, dest));
    }
    if (name === 'git') {
      const at = args.findIndex((x) => x.w === 'clone');
      const src = at >= 0 && args.slice(at + 1).find((x) => x.quoted || !x.w.startsWith('-'));
      if (src) sources.add(src);
    }
    let runsPrograms = !FILE_TOOLS.test(name);
    if (program.includes('/') || program.includes('\\')) {
      const abs = realTarget(dir, program);
      if (!SYSTEM_BIN.test(abs)) {
        // A program given by path: the plugin's own script, or a node or python script in a scratch folder.
        const text = pluginScript(abs) ? '' : readHead(abs);
        if (!pluginScript(abs) && !(SCRIPT_EXT.test(abs) || /^#!.*\b(node|python3?|deno|bun)\b/.test(text || ''))) return false;
        if (!scriptOk(abs)) return false;
      }
      runsPrograms = true;
    }
    // The script an interpreter runs: the plugin's own, or a scratch one the guard can follow. Inline code (node -e,
    // python -c, perl -e) is refused: it can build any path; write it to a scratch file and run that.
    let script = null;
    if (interp) {
      for (const x of args) {
        if (!x.quoted && x.w.startsWith('-')) {
          if (/^(-e|-c|-E|-p|-pe|-pi|-ne|--eval|--print)$/.test(x.w) || (/^(bash|sh|zsh|dash|perl)$/.test(name) && /^-\w*[ceE]/.test(x.w))) return false;
          continue;
        }
        script = x;
        break;
      }
      if (script && !scriptOk(realTarget(dir, script.w))) return false;
      if (!script && fed && !bodiesSafe) return false;
    }
    const checked = [folder];
    for (const x of [...bare.slice(0, Math.max(k, 0)), ...args]) {
      if (sources.has(x) || x === script) continue;
      if (!x.quoted && x.w.startsWith('~') && !/^~(\/|$)/.test(x.w)) return false;
      if (!x.quoted && GLOB.test(x.w)) return false;
      // Every word counts, a bare name too: it is a file in the folder the command runs in, and that may be a link.
      for (const v of pathValues(x.w)) {
        const abs = realTarget(dir, v === '~' || v.startsWith('~/') ? path.join(os.homedir(), v.slice(1)) : v);
        if (pluginScript(abs)) continue;
        if (!place(abs) || hasGitPart(abs)) return false;
        checked.push(abs);
      }
    }
    if (runsPrograms && checked.some((abs) => tainted.some((d) => under(abs, d)) || !repoOk(abs))) return false;
    if (EXTRACTS.test(name) || (name === 'tar' && (/^-?[a-zA-Z]*x[a-zA-Z]*$/.test(args[0]?.w || '') || args.some((x) => /^(--extract|--get)$/.test(x.w))))) tainted.push(...checked);
    written.push(...checked.slice(1));
  }
  return true;
}
