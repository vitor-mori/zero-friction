import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { withoutCredentials } from './plugin-options.mjs';
import { withWslDistro } from './platform.mjs';

// Room for the output of a full check, a test run or git in a large monorepo. Node's default (1 MB) cuts the output
// and fails the call (ENOBUFS), so a passing run would read as failed and git ls-files as "no files".
export const MAX_BUFFER = 256 * 1024 * 1024;

// Runs a shell command from the project config. Returns { ok, code, output }. The timeout stops the shell only: a
// test runner it started can keep running (spawnSync has no process group to stop). The plugin's tokens are left out
// of its environment: no check, formatter or install needs them.
export function sh(command, cwd, timeoutMs = 120000) {
  const r = spawnSync(command, { cwd, shell: true, encoding: 'utf8', timeout: timeoutMs, maxBuffer: MAX_BUFFER, env: withWslDistro(withoutCredentials(process.env)) });
  const output = `${r.stdout || ''}${r.stderr || ''}`;
  return { ok: r.status === 0, code: r.status ?? 1, signal: r.signal || null, output: r.error ? `${output}\n${r.error.message}` : output };
}

// A native crash of the tool itself (access violation, stack overflow, heap corruption, segfault, bus error), not a
// verdict on the code: Windows reports it as an NTSTATUS exit code (cmd.exe passes the child's code through), POSIX as
// a signal, or as 128 + the signal when a shell ran the command. Returns a short name, or null for any other exit.
const WIN_CRASH = { 0xC0000005: '0xC0000005 access violation', 0xC00000FD: '0xC00000FD stack overflow', 0xC0000374: '0xC0000374 heap corruption', 0xC0000409: '0xC0000409 fail fast' };
const POSIX_CRASH = { SIGSEGV: 139, SIGBUS: 135, SIGILL: 132 };
export function nativeCrash(r) {
  if (!r || r.ok) return null;
  if (r.signal && POSIX_CRASH[r.signal]) return r.signal;
  const code = Number(r.code);
  if (!Number.isFinite(code)) return null;
  const u = code >>> 0;
  if (WIN_CRASH[u]) return WIN_CRASH[u];
  if (process.platform !== 'win32') for (const [name, c] of Object.entries(POSIX_CRASH)) if (code === c) return name;
  return null;
}

// sh() for a check (lint, format, types, tests): a command that crashed natively runs once more, so a tool that breaks
// now and then on exit (oxfmt 0.84 on Windows, 1 in about 350 runs) does not fail the gate. Any other exit code is the
// check's verdict and is never retried; a second crash fails. Each crash goes to <git-common-dir>/zero-friction/
// unstable.jsonl (unstable.mjs lists them) and the result says it, so a flaky tool is seen, not hidden. The retry gets
// what is left of timeoutMs and is skipped when under 15 seconds are left.
export function shCheck(command, cwd, timeoutMs = 120000) {
  const start = Date.now();
  const first = sh(command, cwd, timeoutMs);
  const crash = nativeCrash(first);
  if (!crash) return first;
  const left = timeoutMs - (Date.now() - start);
  if (left < 15000) { logCrash(cwd, command, crash, null); return { ...first, crash }; }
  const second = sh(command, cwd, left);
  logCrash(cwd, command, crash, second.ok);
  const note = `[zero-friction] ${command.length > 120 ? `${command.slice(0, 117)}...` : command} crashed (${crash}); ran once more: ${second.ok ? 'passed' : 'failed again'}.`;
  return { ...second, crash, retried: true, output: `${note}\n${second.output}` };
}

function logCrash(cwd, command, crash, passedOnRetry) {
  try {
    const common = gitCommonDir(cwd);
    if (!common) return;
    const f = path.join(common, 'zero-friction', 'unstable.jsonl');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const lines = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).slice(-199) : [];
    lines.push(JSON.stringify({ at: new Date().toISOString(), command, crash, passedOnRetry }));
    fs.writeFileSync(f, `${lines.join('\n')}\n`);
  } catch {}
}

// cmd.exe (Node's shell on Windows) does not understand single quotes, and expands %NAME% even inside double quotes:
// each % is put outside the quotes and escaped (^%), so the name cmd.exe would look up is never a variable's, and the
// program still reads one argument ("a"%"b" joins to a%b).
// One argument only: it is used as files.map(shellQuote) (so the platform is not a second parameter: map passes the index).
export function shellQuote(s) { return shellQuoteFor(s, process.platform); }
export function shellQuoteFor(s, platform) {
  if (platform === 'win32') return `"${String(s).replace(/"/g, '""').replace(/%/g, '"^%"')}"`;
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

// Relative path with forward slashes, for plans, indexes and output read on any OS.
export function relPosix(from, to) { return path.relative(from, to).split(path.sep).join('/'); }

// Every git call reads file names as they are: without core.quotePath=false git prints a name with accents as
// "documenta\303\247\303\243o.md", which matches nothing when passed back as a pathspec or joined to a folder.
const GIT_OPTS = ['-c', 'core.quotePath=false'];

export function git(args, cwd) {
  return execFileSync('git', [...GIT_OPTS, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_BUFFER }).trim();
}
export function tryGit(args, cwd) { try { return git(args, cwd); } catch { return null; } }

// git with a time limit, for the network calls (a slow or absent network must not hang a hook). Null on failure.
export function gitNet(args, cwd, timeout = 60000) {
  const r = spawnSync('git', [...GIT_OPTS, ...args], { cwd, encoding: 'utf8', timeout, maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
  return r.status === 0 ? (r.stdout || '').trim() : null;
}

// Names from a git command run with -z, one per entry (names may hold spaces, line breaks or accents).
export function zList(out) { return out ? out.split('\0').filter(Boolean) : []; }

// git's common folder (the main checkout's .git, shared by every worktree), absolute, or null outside git.
export function gitCommonDir(root) {
  const d = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], root);
  return d ? path.resolve(d) : null;
}

// Adds `line` to the repository's own ignore list (<git-common-dir>/info/exclude, never committed) once.
export function excludeLocally(root, line) {
  const common = gitCommonDir(root);
  if (!common) return false;
  const exclude = path.join(common, 'info', 'exclude');
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  const cur = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
  if (!cur.split(/\r?\n/).includes(line)) fs.appendFileSync(exclude, `${cur && !cur.endsWith('\n') ? '\n' : ''}${line}\n`);
  return true;
}

// Where the current work started: the merge-base with the base branch (or with origin/<base> when working on the
// base branch itself), so work already committed on a branch is still "changed". Null when there is no base.
export function workBase(cwd, base = 'main') {
  const branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
  const ref = branch && branch !== base ? base : `origin/${base}`;
  if (tryGit(['rev-parse', '--verify', '--quiet', ref], cwd) == null) return null;
  return tryGit(['merge-base', ref, 'HEAD'], cwd) || null;
}

// Files changed by the current work: committed since `start` (a commit, such as branch-start's ownBase) or else since
// workBase (when given a base), staged, unstaged and untracked.
export function changedFiles(cwd, base, start) {
  const from = start !== undefined ? start : base ? workBase(cwd, base) : null;
  const tracked = (from && tryGit(['diff', '-z', '--name-only', from], cwd)) ?? tryGit(['diff', '-z', '--name-only', 'HEAD'], cwd) ?? tryGit(['diff', '-z', '--name-only'], cwd) ?? '';
  const untracked = tryGit(['ls-files', '-z', '--others', '--exclude-standard'], cwd) ?? '';
  return [...new Set([...zList(tracked), ...zList(untracked)])];
}

// Process helpers shared by the locks and the daemon stop.
export const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// A lock beside `target` (a folder, `${target}.zf-lock`: mkdir is atomic everywhere), for files several processes
// rewrite at once (worktrees created together by a workflow). The holder writes its pid in it: a lock whose process
// is gone, or older than `staleMs`, is taken over. Returns the release function, or null after `waitMs` (the caller
// then goes on without the lock).
export function mkdirLock(target, { waitMs = 3000, staleMs = 10000 } = {}) {
  const lock = `${target}.zf-lock`;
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
        if (old || (pid && pid !== process.pid && !alive(pid))) {
          // Taken over by renaming first, so two processes that both see it stale do not both end up holding it.
          const gone = `${lock}-gone-${process.pid}-${Date.now()}`;
          try { fs.renameSync(lock, gone); fs.rmSync(gone, { recursive: true, force: true }); } catch {}
          continue;
        }
      } catch {}
      if (Date.now() > end) return null;
      sleep(25 + Math.floor(Math.random() * 50));
    }
  }
}

// One argument for cmd.exe running a batch file: quoted for the program's own argument parser (backslashes before a
// quote doubled, the quote escaped), then every character cmd.exe treats as special escaped with ^, twice for a
// batch file, because the batch file reads the line again when it passes %* on (npm's .cmd shims do).
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
export function quoteCmdArg(arg, batch = true) {
  let s = String(arg);
  if (/[\r\n]/.test(s)) throw new Error('an argument with a line break cannot pass through cmd.exe; pass it on stdin');
  s = s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
  s = `"${s}"`.replace(CMD_META, '^$1');
  return batch ? s.replace(CMD_META, '^$1') : s;
}

// The program `bin` names on Windows: a path as given, else the first PATH folder holding it with a PATHEXT
// extension. Null when not found.
export function findOnPath(bin, env = process.env, platform = process.platform) {
  const exts = platform === 'win32' ? (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : [''];
  const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
  const withExt = (f) => (path.extname(f) && isFile(f) ? f : exts.map((e) => f + e.toLowerCase()).find(isFile) || exts.map((e) => f + e).find(isFile) || null);
  if (/[\\/]/.test(bin)) return withExt(bin);
  for (const dir of String(env.PATH || env.Path || '').split(platform === 'win32' ? ';' : path.delimiter).filter(Boolean)) {
    const hit = withExt(path.join(dir, bin));
    if (hit) return hit;
  }
  return null;
}

// How to start `bin` with `args` and no shell in between, so arguments with spaces, & | > ^ or quotes reach the
// program as they are: { command, args, options }. POSIX and a Windows .exe start directly (Node quotes for them); a
// Windows .cmd or .bat (npm's shims: claude, gemini, codegraph) needs cmd.exe, so the line is built and quoted here.
export function commandFor(bin, args = [], { env = process.env, platform = process.platform } = {}) {
  if (platform !== 'win32') return { command: bin, args, options: {} };
  const found = findOnPath(bin, env, platform);
  if (!found || !/\.(cmd|bat)$/i.test(found)) return { command: found || bin, args, options: {} };
  const line = [quoteCmdArg(found, false), ...args.map((a) => quoteCmdArg(a))].join(' ');
  return { command: env.ComSpec || env.COMSPEC || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], options: { windowsVerbatimArguments: true } };
}

// spawnSync without a shell on every system: see commandFor. Same result object as spawnSync.
export function spawnCmd(bin, args = [], opts = {}) {
  const c = commandFor(bin, args, { env: opts.env || process.env });
  return spawnSync(c.command, c.args, { maxBuffer: MAX_BUFFER, ...opts, ...c.options, shell: false });
}
