// The read-only rule: the reviewer and researcher agents cannot write, by the edit tools or by any shell command.
import { deny } from '../../scripts/lib/hookio.mjs';
import { loadConfig, PLUGIN_ROOT } from '../../scripts/lib/config.mjs';
import { isWriteShell } from './shell-writes.mjs';
import { unquoted, packageCalls, pluginScripts, inlineCode } from './command-parts.mjs';
import { editShell, segmentFolders, commandWords, realTarget } from './edit-shell.mjs';
import { scriptRun, EXEMPT, checkoutsOf } from './scratch.mjs';
import { scratchWork, tempRoots, gitSettings, scratchPlace } from './scratch-work.mjs';
import { isScratch, outsideAll } from './scratch.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// More ways a command writes, held only for the read-only agents (a project's own sessions run them on purpose):
// a formatter or linter that rewrites, a generator, an output file, a stream sent to a file.
const READ_ONLY_WRITES = [
  [/(^|\s)--(write|fix|apply|apply-unsafe)\b/, '--write or --fix rewrites files'],
  [/\baudit\s+fix\b|(^|\s)(--update|--updateSnapshot|--update-snapshots)\b/, 'this command updates files'],
  [/\bnx\s+(g|generate|migrate|release|repair|sync|init|add|import|reset|format(?!:check))\b/, 'this nx command writes files'],
  [/\b(curl|wget)\b[^|;&]*\s(-o|-O|--output|--output-document|--remote-name)\b/, 'the download is written to a file'],
  [/\s--(output|outputFile|output-file|outDir|outFile|out-dir|out-file)(=|\s)/, 'the output goes to a file'],
  [/(^|[\s;&|(])\d>>?\s*(?!&|\/dev\/null\b|nul\b|NUL\b)\S/, 'a stream is sent to a file'],
  [/&>>?\s*(?!\/dev\/null\b|nul\b|NUL\b)\S/, 'the output is sent to a file'],
];
// Package scripts and runner tasks that only read: tests (end-to-end ones too), lint without a fix, type checks,
// format checks.
const READ_TASK = /^(test|t|e2e|lint|check|typecheck|type-check|tsc|validate|verify|audit|outdated|ls|list|view|info|show|why|help|nx|run-many|affected|graph|(?:format|fmt|prettier)[:._-]check)([:._-][\w:.-]*)?$/;
const WRITE_TASK = /fix|write|update|snapshot|generate|format(?![:._-]check)|install|publish|release|deploy|clean/i;
const readTask = (name) => READ_TASK.test(name) && !WRITE_TASK.test(name);
// Tools a read-only agent may run through npx, pnpm dlx/exec, npm exec, yarn dlx/exec or bunx: they test, lint or
// check, and the --write/--fix rule above holds them to that. tsc and vue-tsc only with --noEmit, playwright only
// with test. Any other package may write.
export const READ_ONLY_TOOLS = ['nx', 'vitest', 'jest', 'mocha', 'ava', 'eslint', 'oxlint', 'stylelint', 'prettier', 'biome', 'markdownlint', 'markdownlint-cli2', 'cspell', 'knip', 'jscpd', 'depcheck', 'madge', 'tsc', 'vue-tsc', 'playwright'];
// The plugin's own scripts a reviewer runs (lenses 2 to 4) and that only read; any other plugin script writes
// (plans, worktrees, records) and is not for a read-only agent. `config.mjs set`, `ready.mjs reviewed` and `ready.mjs blocked` write.
export const READ_ONLY_SCRIPTS = ['reuse-scan', 'list-generators', 'reinvented', 'records', 'new-units', 'changed-lines', 'component-home', 'published', 'status', 'config', 'ready', 'detect-docs', 'commit-convention', 'ci-config'];

const toolName = (pkg) => ({ '@biomejs/biome': 'biome', '@playwright/test': 'playwright', typescript: 'tsc' }[pkg] || pkg);

// Code given to node -e that changes files or runs other commands (a read-only agent's own rule; editShell holds
// the writes for every session).
const NODE_CHANGES = /\b(?:rm|unlink|mkdir|rmdir|rename|copyFile|cp|symlink|link|truncate|chmod|chown|utimes|write|writeFile|appendFile)(?:Sync)?\s*\(|\bcreateWriteStream\b|\bchild_process\b/;

// Python given inline (python -c) that changes files or runs commands.
const PY_CHANGES = /\bopen\s*\([^)]*['"][wax]\+?b?['"]|\bos\.(remove|unlink|rename|replace|mkdir|makedirs|rmdir|removedirs|system|popen|chmod|chown|symlink|link|truncate|write|chdir|exec\w*|spawn\w*)\b|\bshutil\.|\bsubprocess\b|\.write_(text|bytes)\b|\.(unlink|rmdir|mkdir|touch|rename|replace|symlink_to|hardlink_to)\(/;
// A script that writes files or runs other commands (a child process can be a git commit as well as anything else).
const SCRIPT_CHANGES = /\bchild_process\b|\b(execSync|execFileSync|spawnSync|execFile|spawn|fork)\s*\(|\bsubprocess\b|\bos\.(system|popen|exec\w*|spawn\w*)\b|\b(writeFileSync|appendFileSync|writeFile|appendFile|renameSync|copyFileSync|copyFile|cpSync|rmSync|rm|unlinkSync|unlink|mkdirSync|symlinkSync|linkSync|truncateSync|createWriteStream|write_text|write_bytes)\b|\bopen\([^)]*['"][wax]|\bshutil\./;
// git settings and folders given through the environment of one command (GIT_CONFIG_COUNT with an alias runs any
// program; GIT_DIR points git at another repository), and git grep's pager option, which runs a program.
const GIT_ENV_SET = /(^|[\s;&|(])(export\s+|env\s+)?(GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+|GLOBAL|SYSTEM)|GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|EXTERNAL_DIFF|PAGER|EDITOR|SEQUENCE_EDITOR|SSH_COMMAND|SSH|ASKPASS|EXEC_PATH|PROXY_COMMAND))=/;
const GIT_GREP_PAGER = /\bgit\b[^;&|\n]*\sgrep\b[^;&|\n]*\s(-O|--open-files-in-pager)/;

// Reading the scripts a command runs. A read-only agent can write only in scratch folders (scratch-work.mjs), so a
// script there may be one it wrote: run from a checkout, its `git commit` moved the real branch. Each script is read
// and held to the same checks as the command itself.
const SHELLS = /^(sh|bash|zsh|dash|ksh|mksh|fish)$/;
const CODE_RUNNERS = /^(node|nodejs|python[\d.]*|bun|deno|tsx|ts-node|perl|ruby|php|lua)$/;
const WRAPPERS = /^(env|exec|command|builtin|nohup|time|nice|ionice|stdbuf|timeout|chronic)$/;
// node's options whose value is a file it runs first (node -r /tmp/x.cjs --version runs x.cjs).
const NODE_PRELOAD = /^(-r|--require|--import|--loader|--experimental-loader)$/;
const HEREDOC = /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n([\s\S]*?)\n\s*\2(?=\n|$)/g;

// The scripts and programs by path that a command runs: { word, file (absolute, or null when the guard cannot read
// its path: a variable, a relative path after a cd it cannot follow), kind, runner, dir }. kind is 'shell' (sh x.sh,
// source x.sh, . x.sh, sh < x.sh), 'code' (node, python and the like with a file) or 'program' (a path run directly:
// /tmp/x.sh, ./run, an executable with a shebang). Heredoc bodies are taken out (the shell checks read them as they
// are); the code given to sh -c and eval is read too.
export function scriptRuns(cmd, cwd, depth = 0) {
  const root = process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT;
  const text = String(cmd || '').replace(/\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT\b/g, root).replace(HEREDOC, (_, q, tag, rest) => `<<HEREDOC ${rest}`);
  const out = [];
  const add = (x, kind, runner, dir) => {
    if (!x) return;
    let w = x.w;
    if (!x.quoted && (w === '~' || w.startsWith('~/'))) w = path.join(os.homedir(), w.slice(1));
    const known = !x.unknown && !(!x.quoted && /[*?[]/.test(w)) && (path.isAbsolute(w) || dir !== null);
    out.push({ word: x.w, file: known ? realTarget(dir ?? cwd, w) : null, kind, runner, dir });
  };
  for (const { text: seg, dir, cd } of segmentFolders(text, cwd)) {
    if (cd || !seg.trim()) continue;
    const words = commandWords(seg);
    let i = 0;
    while (i < words.length && !words[i].quoted && (/^\w+=/.test(words[i].w) || WRAPPERS.test(words[i].w))) {
      const wrapper = WRAPPERS.test(words[i].w) ? words[i].w : '';
      i++;
      if (!wrapper) continue;
      while (i < words.length && !words[i].quoted && (words[i].w.startsWith('-') || /^\w+=/.test(words[i].w))) i += /^-(u|n|S|s|k)$/.test(words[i].w) ? 2 : 1;
      if (wrapper === 'timeout' && i < words.length) i++;
    }
    const prog = words[i];
    if (!prog) continue;
    const name = path.basename(prog.w);
    const rest = words.slice(i + 1);
    // An input redirection feeds a shell its script (sh < x.sh).
    const input = rest.findIndex((x) => !x.quoted && /^<(?!<)/.test(x.w));
    const fromInput = input >= 0 ? (rest[input].w === '<' ? rest[input + 1] : { ...rest[input], w: rest[input].w.slice(1) }) : null;
    if (!prog.quoted && SHELLS.test(name)) {
      let file = null;
      for (let j = 0; j < rest.length; j++) {
        const x = rest[j];
        if (!x.quoted && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(x.w)) { if (rest[j + 1] && depth < 3) out.push(...scriptRuns(rest[j + 1].w, dir ?? cwd, depth + 1)); file = undefined; break; }
        if (!x.quoted && /^[-+]o$/.test(x.w)) { j++; continue; }
        if (!x.quoted && (/^[-+]/.test(x.w) || /^[<>]|^\d*>/.test(x.w) || x.w === '<<HEREDOC')) { if (/^[<>]$|^\d*>>?$/.test(x.w)) j++; continue; }
        file = x; break;
      }
      if (file !== undefined) add(file || fromInput, 'shell', name, dir);
    } else if (!prog.quoted && /^(source|\.)$/.test(prog.w)) {
      add(rest[0], 'shell', 'source', dir);
    } else if (!prog.quoted && prog.w === 'eval') {
      if (depth < 3) out.push(...scriptRuns(rest.map((x) => x.w).join(' '), dir ?? cwd, depth + 1));
    } else if (!prog.quoted && CODE_RUNNERS.test(name)) {
      let j = 0;
      if (name === 'deno' && rest[0]?.w === 'run') j = 1;
      for (; j < rest.length; j++) {
        const x = rest[j];
        if (x.quoted || !x.w.startsWith('-')) { add(x, 'code', name, dir); break; }
        if (/^(-e|-c|-p|-pe|-m|--eval|--print|-)$/.test(x.w)) break;
        const eq = x.w.match(/^(--require|--import|--loader|--experimental-loader)=(.+)$/);
        if (eq) add({ w: eq[2] }, 'code', name, dir);
        else if (NODE_PRELOAD.test(x.w)) { add(rest[j + 1], 'code', name, dir); j++; }
      }
    } else if (/[\\/]/.test(prog.w) || (!prog.quoted && prog.w.startsWith('~'))) {
      add(prog, 'program', '', dir);
    }
  }
  return out;
}

const under = (abs, d) => { const a = path.resolve(abs); const k = path.resolve(d); return a === k || a.startsWith(k.endsWith(path.sep) ? k : k + path.sep); };
// The interpreter a script's first line names (#!/bin/sh, #!/usr/bin/env -S node --flag), or '' for none.
function shebang(text) {
  const m = String(text).match(/^#!\s*(\S+)((?:[ \t]+\S+)*)/);
  if (!m) return '';
  const words = [path.basename(m[1]), ...m[2].trim().split(/\s+/).filter(Boolean)];
  if (words[0] !== 'env') return words[0];
  return path.basename(words.slice(1).find((w) => !w.startsWith('-') && !/^\w+=/.test(w)) || '');
}

// Why a script a command runs would write, or null. A node or python script outside every checkout is read for writes
// and child processes, as before. A shell script or a program run by path in a scratch folder (where a read-only agent
// can write) is read: a shell script's commands go through readOnlyWrite themselves, a node or python one through the
// script check, and one the guard cannot read (not there yet, a binary, another language, a path it cannot follow)
// is refused. Scripts in a checkout, the plugin or a system folder are the project's or the machine's tools.
function scriptWrites(run, opts, depth) {
  const { checkouts = [], exempt = [], cwd } = opts;
  const guarded = [...exempt, PLUGIN_ROOT];
  if (run.kind === 'code' && /^(node|nodejs|python[\d.]*|bun|deno|tsx|ts-node)$/.test(run.runner)) {
    const file = run.file;
    if (!file || /[\\/]node_modules[\\/]/.test(file) || !outsideAll(file, checkouts) || !isScratch(file, checkouts, guarded)) return null;
    const text = readHead(file);
    return text !== null && SCRIPT_CHANGES.test(text) ? `${file} writes files or runs commands` : null;
  }
  const what = run.kind === 'program' ? `the program ${run.word}` : `the script ${run.word}`;
  if (!run.file) return `${what} is named through a variable or a relative path the guard cannot follow, so it cannot be read`;
  const file = run.file;
  if (!outsideAll(file, checkouts) || guarded.some((d) => under(file, d)) || !scratchPlace(file, { checkouts, exempt: guarded })) return null;
  const text = readHead(file);
  if (text === null) return `${what} cannot be read (not there yet, or not a file)`;
  if (text.includes('\0')) return `${what} is a binary in a scratch folder, which the guard cannot read`;
  // A script run by path with no shebang is run by the shell; one given to a shell is read as a shell script.
  const interp = run.kind === 'program' ? shebang(text) || 'sh' : run.kind === 'shell' ? 'sh' : run.runner;
  if (/^(node|nodejs|python[\d.]*|bun|deno|tsx|ts-node)$/.test(interp)) return SCRIPT_CHANGES.test(text) ? `${file} writes files or runs commands` : null;
  if (!SHELLS.test(interp)) return `${what} runs through ${interp}, which the guard cannot read`;
  if (depth >= 3) return `${what} runs scripts nested deeper than the guard follows`;
  const body = text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const why = readOnlyWrite(body, { ...opts, cwd: run.dir ?? cwd, depth: depth + 1 });
  return why ? `${what} runs a command that writes (${why})` : null;
}

function readHead(file) {
  try { const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(200000); const n = fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd); return buf.subarray(0, n).toString('utf8'); } catch { return null; }
}

// A PATH that puts a scratch folder, a relative folder or one the guard cannot read first runs a program there under
// a known name (PATH=/tmp/x git status). $PATH, $HOME and ~ are fine.
function pathWrites(words, checkouts, exempt) {
  for (const x of words) {
    const m = String(x.w).match(/^PATH=(.*)$/);
    if (!m) continue;
    for (let e of m[1].split(':')) {
      if (/^\$\{?PATH\}?$/.test(e) || e === '') continue;
      e = e.replace(/^(\$\{?HOME\}?|~)(?=\/|$)/, os.homedir());
      if (/[$`]/.test(e) || !path.isAbsolute(e)) return 'a PATH with a folder the guard cannot read can run a program from anywhere under a known name';
      if (scratchPlace(path.resolve(e), { checkouts, exempt })) return 'a PATH with a scratch folder runs a program from there under a known name';
    }
  }
  return null;
}

// Why a command would write, for a read-only agent, or null. Also catches what the edit checks catch for everyone
// (`node -e` writing files, a scratch script that writes).
export function readOnlyWrite(cmd, { cwd = process.cwd(), root = null, checkouts = [], exempt = [], depth = 0 } = {}) {
  const c = String(cmd || '');
  const opts = { cwd, root, checkouts, exempt };
  // Write patterns read the command without its quoted text, so a search (rg "nx g ") is not a write.
  const u = unquoted(c);
  if (isWriteShell(u)) return 'this shell command writes';
  const edit = editShell(c);
  if (edit) return `${edit} writes files`;
  if (inlineCode(c, 'node', '-e|--eval|-p|--print|-pe').some((x) => NODE_CHANGES.test(x))) return 'node changing files';
  if (inlineCode(c, 'python3?', '-c').some((x) => PY_CHANGES.test(x))) return 'python changing files or running commands';
  if (GIT_ENV_SET.test(u)) return 'git settings or folders set through the environment can run programs or reach another repository';
  if (GIT_GREP_PAGER.test(u)) return '`git grep -O` runs a program';
  for (const seg of u.split(/[;&|\n]+/)) {
    const g = gitSettings(seg.trim().split(/\s+/));
    if (g.unsafe) return g.unsafe;
    if (g.write) return '`git config` changes the repository\'s settings';
  }
  const hit = READ_ONLY_WRITES.find(([rx]) => rx.test(u));
  if (hit) return hit[1];
  for (const p of packageCalls(u)) {
    if (p.script && !readTask(p.script)) return `\`${p.pm} ${p.script}\` is not a test, lint or check script`;
    if (p.call) return `\`${p.run} -c\` runs a whole command line, which may write`;
    if (!p.tool) continue;
    const tool = toolName(p.tool);
    if (!READ_ONLY_TOOLS.includes(tool)) return `\`${p.run} ${p.tool}\` runs a package that is not a known read-only tool (${READ_ONLY_TOOLS.join(', ')})`;
    if (['tsc', 'vue-tsc'].includes(tool) && !p.rest.includes('--noEmit')) return `\`${tool}\` without --noEmit writes its output`;
    if (tool === 'playwright' && p.rest.find((w) => !w.startsWith('-')) !== 'test') return '`playwright` other than `playwright test` installs or writes files';
  }
  // nx run <project>:<target>, nx <target> <project>, nx run-many/affected -t <targets>.
  for (const m of u.matchAll(/\bnx\s+run\s+[\w@./-]+:([\w:-]+)/g)) if (!readTask(m[1].split(':')[0])) return `the nx target ${m[1]} is not a test, lint or check`;
  for (const m of u.matchAll(/\bnx\s+(?:run-many|affected)\b[^;&|]*?\s(?:-t|--targets?|--target)(?:=|\s+)([\w:,-]+)/g)) {
    const bad = m[1].split(',').find((t) => !readTask(t));
    if (bad) return `the nx target ${bad} is not a test, lint or check`;
  }
  const direct = u.match(/\bnx\s+(build|serve|deploy|preview|start|dev)\b/);
  if (direct) return `\`nx ${direct[1]}\` writes build output or starts a server`;
  // The plugin's scripts: only the ones that read; a subcommand after flags (config.mjs --user set) counts too.
  for (const { name, rest } of pluginScripts(c, cwd)) {
    const words = rest.split(/\s+/);
    if (!READ_ONLY_SCRIPTS.includes(name)) return `the plugin's ${name}.mjs changes files or state`;
    if (name === 'config' && words.some((w) => /^(set|unset|init|migrate)$/.test(w))) return '`config.mjs set` changes the config';
    if (name === 'ready' && (words.includes('reviewed') || words.includes('blocked'))) return `\`ready.mjs ${words.includes('reviewed') ? 'reviewed' : 'blocked'}\` writes the plan`;
  }
  // The plugin's scripts were judged above, by name.
  const script = scriptRun(c, cwd, root, { exempt: [...exempt, PLUGIN_ROOT], checkouts });
  if (script) return `${script} writes files`;
  for (const { text: seg } of segmentFolders(c.replace(HEREDOC, (_, q, tag, rest) => `<<HEREDOC ${rest}`), cwd)) {
    const p = pathWrites(commandWords(seg), checkouts, [...exempt, PLUGIN_ROOT]);
    if (p) return p;
  }
  for (const run of scriptRuns(c, cwd)) {
    const why = scriptWrites(run, opts, depth);
    if (why) return why;
  }
  return null;
}

// PowerShell's own ways to write (Claude Code's PowerShell tool on Windows): cmdlets that change files or items, their
// usual aliases, a redirection to a file, and .NET calls that write.
const PS_CMDLETS = /\b(Set-Content|Add-Content|Clear-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item|Rename-Item|Set-Item|Set-ItemProperty|New-ItemProperty|Remove-ItemProperty|Export-Csv|Export-Clixml|Expand-Archive|Compress-Archive|Start-Process|Invoke-Expression|Tee-Object)\b|\[(System\.)?IO\.(File|Directory)\]::(Write|Append|Create|Delete|Move|Copy|Replace)|\s-OutFile\b|(^|[^-\w])>>?\s*(?!\$null\b)\S/i;
// Aliases count only where a command starts: `rm` inside a path is no command.
const PS_ALIASES = /(^|[;|&({]\s*)(iex|ni|ri|rm|del|erase|rd|rmdir|mi|move|mv|cpi|copy|cp|ren|rni|sc|ac|tee|mkdir|md)(\s|$)/i;
export function powershellWrite(cmd) {
  const u = unquoted(String(cmd || ''));
  return PS_CMDLETS.test(u) || PS_ALIASES.test(u.trim()) ? 'this PowerShell command changes files' : null;
}

// A read-only agent's call: an edit tool is denied, a shell command (Bash or PowerShell) only when it writes; anything
// else goes through. Ends the hook either way.
// The checkouts a read-only agent's scratch work must keep out of: the project's (CLAUDE_PROJECT_DIR) and, unless the
// agent already works in the system temp while the project is known, those of the folder it runs in.
export function keptCheckouts(cwd, env = process.env) {
  const rootOf = (dir) => { try { return loadConfig(dir).root; } catch { return null; } };
  const project = env.CLAUDE_PROJECT_DIR ? rootOf(env.CLAUDE_PROJECT_DIR) : null;
  const inTemp = tempRoots(env).some((d) => { const r = path.relative(d, path.resolve(cwd)); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); });
  const here = project && inTemp ? null : rootOf(cwd);
  return [...new Set([...(project ? checkoutsOf(project) : []), ...(here ? checkoutsOf(here) : [])])];
}

export function readOnlyRule(agent, tool, cwd, command, { writes }) {
  if (writes) deny(`The ${agent} agent is read-only. Report the change as a finding instead of making it.`);
  if (tool === 'Bash' || tool === 'PowerShell') {
    let root = null;
    try { ({ root } = loadConfig(cwd)); } catch {}
    const kept = keptCheckouts(cwd);
    const opts = { cwd, root, checkouts: kept.length ? kept : checkoutsOf(root), exempt: EXEMPT() };
    const why = (tool === 'PowerShell' && powershellWrite(command)) || readOnlyWrite(command, opts);
    // Work on a copy in a scratch folder (git init, a commit, a plugin script run on it) reproduces a finding and
    // changes no checkout: it goes through when the guard can follow every path of it (scratch-work.mjs).
    const scratch = why && tool === 'Bash' && scratchWork(command, cwd, { checkouts: kept, exempt: EXEMPT(), isRead: (seg, dir) => !readOnlyWrite(seg, { ...opts, cwd: dir }) });
    if (why && !scratch) deny(`The ${agent} agent is read-only; ${why}. Use read-only commands: git diff, git log, git show, cat, grep, the project's test, lint and check scripts without --fix, --write or --update, through npx or dlx only ${READ_ONLY_TOOLS.join(', ')}, and the plugin's read-only scripts (${READ_ONLY_SCRIPTS.join(', ')}). To reproduce something, work on a copy in the system temp: \`cd /tmp/<folder> && <commands joined by &&>\`, with literal paths (no variables, globs or links), naming no path in a checkout except as what cp or git clone copies from; copy a repository with git clone (a cp of a checkout keeps its link to the real repository), and put code in a script file there rather than node -e.`);
  }
  process.exit(0);
}
