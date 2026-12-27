#!/usr/bin/env node
// PreToolUse: read-only agents cannot write; worktree sessions cannot write outside their worktree;
// a new file in a place a registered generator creates is stopped once with the generator's command.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, deny, agentName, bumpCounter, READ_ONLY_AGENTS, pathKey } from '../scripts/lib/hookio.mjs';
import { loadConfig, generatorCreating, PLUGIN_ROOT, DELIVERIES } from '../scripts/lib/config.mjs';
import { matches } from '../scripts/lib/glob.mjs';
import { isFrozen } from '../scripts/lib/gates.mjs';
import { tryGit } from '../scripts/lib/run.mjs';
import { linkedWorktreeOf, mainCheckoutRoot, checkoutOf, allCheckouts } from '../scripts/lib/worktree-paths.mjs';

const WRITE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

// git's global options, which may stand between `git` and its subcommand (git -C . commit, git --no-pager push).
const GIT_GLOBAL = String.raw`(?:\s+(?:-[Cc]\s+\S+|--(?:git-dir|work-tree|namespace|exec-path|config-env)(?:=\S+|\s+\S+)|--no-pager|--paginate|-[pP]|--bare|--no-replace-objects|--no-optional-locks|--(?:literal|glob|noglob|icase)-pathspecs))*`;
// sed and perl in place: -i alone, clustered (-pi, -ni, -Ei) or long (--in-place).
const SED_I = /\bsed\b[^|;&]*\s(?:-[a-zA-Z]*i|--in-place)/;
const PERL_I = /\bperl\b[^|;&]*\s-(?![MmIdx])[a-zA-Z]*i/;
// Shell commands that change files, git state or installed packages.
const WRITE_SHELL = [
  /(^|[\s;&|(])(rm|mv|cp|mkdir|rmdir|touch|chmod|chown|ln|truncate|dd|install|patch|unlink|shred)\s/,
  /(^|[^<>2&=-])>>?\s*(?!\/dev\/null|&|nul\b)\S/,
  /\btee\b/, SED_I, PERL_I,
  new RegExp(String.raw`\bgit${GIT_GLOBAL}\s+(commit|push|checkout|switch|reset|add|rm|mv|merge|rebase|cherry-pick|revert|stash|clean|restore|tag|branch\s+-[dDmM]|apply|am|worktree\s+(add|remove|move|prune))\b`),
  // find that deletes, writes a list to a file, or runs a command that writes or a shell on each match.
  /\bfind\b[^|;&]*\s-(delete|fprint0?|fprintf|fls)\b/,
  /\bfind\b[^|;&]*\s-(exec|execdir|ok|okdir)\s+(?:\S*\/)?(rm|mv|cp|mkdir|rmdir|touch|chmod|chown|ln|truncate|dd|unlink|shred|sed|perl|tee|git|sh|bash|zsh|node|python3?)\b/,
  /\b(npm|pnpm|yarn|bun)\s+(i|install|add|remove|uninstall|update|ci|publish|link)\b/,
  /\bpip3?\s+install\b/, /\bgh\s+pr\s+(create|merge|close|comment|review)\b/,
];
export function isWriteShell(cmd) { return WRITE_SHELL.some((rx) => rx.test(cmd || '')); }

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
// Flags of a package manager that take the next word as their value (npm's -w names a workspace; pnpm's is a switch).
const PM_VALUE_FLAGS = ['--filter', '-F', '--dir', '-C', '--workspace', '--prefix', '--cwd', '--loglevel', '--reporter'];
// The plugin's own scripts a reviewer runs (lenses 2 to 4) and that only read; any other plugin script writes
// (plans, worktrees, records) and is not for a read-only agent. `config.mjs set` and `ready.mjs reviewed` write.
export const READ_ONLY_SCRIPTS = ['reuse-scan', 'list-generators', 'reinvented', 'records', 'new-units', 'changed-lines', 'component-home', 'published', 'status', 'config', 'ready', 'detect-docs', 'commit-convention'];

// The command with each quoted string that holds a space replaced by Q (a quoted single word stays, unquoted), so
// a search for "nx g " or "rm -rf" is not taken for the command. The code given to a shell (sh -c "…", eval "…",
// cmd /c "…", powershell -Command "…") is added after it, so it is still read.
export function unquoted(cmd, depth = 0) {
  const inner = [];
  const s = String(cmd || '').replace(/((?<![\w-])(?:sh|bash|zsh|dash|cmd|powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*(?:-c|\/c|-Command)\s+|(?<![\w-])eval\s+)?("((?:[^"\\]|\\.)*)"|'([^']*)')/gi, (all, shell, q, dq, sq) => {
    const text = dq ?? sq ?? '';
    if (shell) { if (depth < 3) inner.push(unquoted(text, depth + 1)); return `${shell}Q`; }
    return /[\s<>|&;$`()]/.test(text) || text === '' ? 'Q' : text;
  });
  return inner.length ? `${s} ; ${inner.join(' ; ')}` : s;
}

// Each package manager call of a command: { pm, script } for a package script, { pm, tool } for a package run by
// npx, dlx or exec. Flags and their values (--filter web, -C dir, npm -w pkg) are skipped, and so is yarn's
// `workspace <name>`.
export function packageCalls(cmd) {
  const out = [];
  for (const seg of String(cmd || '').split(/;|&&|\|\||\||&|\(|\)|\n/)) {
    const t = seg.trim().split(/\s+/).filter(Boolean);
    // The package manager starts the command, after env assignments and wrappers (cross-env, dotenv --): a search
    // for the word (rg npm docs) is not a call.
    let i = t.findIndex((w) => /^(npm|pnpm|yarn|bun|npx|bunx|pnpx)(\.cmd|\.exe)?$/i.test(w));
    if (i < 0 || !t.slice(0, i).every((w) => /^(\w+=\S*|cross-env(-shell)?|env|time|nice|nohup|call|dotenv(-cli)?|-{1,2}[\w-]*(=\S*)?|\.env[\w.-]*)$/.test(w))) continue;
    const pm = t[i].toLowerCase().replace(/\.(cmd|exe)$/, '');
    let exec = ['npx', 'bunx', 'pnpx'].includes(pm);
    let call = false;
    const valueFlag = (w) => PM_VALUE_FLAGS.includes(w) || (pm === 'npm' && w === '-w') || (exec && ['-p', '--package'].includes(w));
    const next = () => {
      for (i++; i < t.length; i++) {
        if (t[i] === '--') continue;
        if (!t[i].startsWith('-')) return t[i];
        if (exec && /^(-c|--call)(=|$)/.test(t[i])) call = true;
        if (!t[i].includes('=') && (valueFlag(t[i]) || (exec && ['-c', '--call'].includes(t[i])))) i++;
      }
      return null;
    };
    let word = exec ? null : next();
    if (pm === 'yarn' && word === 'workspace') { next(); word = next(); }
    const via = !exec && ['exec', 'dlx', 'x'].includes(word) ? word : '';
    if (via) { exec = true; word = null; }
    if (exec) {
      const tool = next();
      const run = via ? `${pm} ${via}` : pm;
      // npm exec -c "<command>" runs a whole command line: not one tool to check.
      if (call) out.push({ pm, run, tool: '', call: true, rest: [] });
      else if (tool) out.push({ pm, run, tool: tool.replace(/^(@[^/]+\/[^@]+|[^@]+)@.*$/, '$1'), rest: t.slice(i + 1) });
      continue;
    }
    if (word === 'run' || word === 'run-script') word = next();
    if (word) out.push({ pm, script: word });
  }
  return out;
}

const toolName = (pkg) => ({ '@biomejs/biome': 'biome', '@playwright/test': 'playwright', typescript: 'tsc' }[pkg] || pkg);

// The folders a command changes into (cd, pushd), resolved from cwd, for scripts named relative to them.
function cdTargets(cmd, cwd) {
  const out = [];
  for (const m of String(cmd || '').matchAll(/(?:^|[;&|(\s])(?:cd|pushd)\s+(?:\/d\s+)?("[^"]+"|'[^']+'|[^\s;&|]+)/gi)) {
    const dir = m[1].replace(/^["']|["']$/g, '').replace(/\$\{?CLAUDE_PLUGIN_ROOT\}?/g, process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT);
    out.push(path.resolve(cwd, dir));
  }
  return out;
}

// The plugin's scripts a command runs: { name, rest }, wherever the path is spelled from (absolute, through
// ${CLAUDE_PLUGIN_ROOT}, or relative to the working folder or a folder the command changes into).
export function pluginScripts(cmd, cwd = process.cwd()) {
  const c = String(cmd || '');
  const roots = [PLUGIN_ROOT, process.env.CLAUDE_PLUGIN_ROOT].filter(Boolean);
  const keys = roots.map((r) => pathKey(path.resolve(r)));
  const fwd = roots.map((r) => r.split('\\').join('/'));
  const bases = [cwd, ...cdTargets(c, cwd)];
  const out = [];
  const SCRIPT = /(?<![\w.-])scripts[\\/]([\w-]+)[\\/]([\w-]+)\.mjs\b/;
  const consider = (prefixRaw, name, rest) => {
    const prefix = prefixRaw.replace(/\$\{?CLAUDE_PLUGIN_ROOT\}?/g, process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT);
    const at = prefix.split('\\').join('/').replace(/\/+$/, '');
    const dirs = path.isAbsolute(prefix) || /^[A-Za-z]:[\\/]/.test(prefix) ? [prefix] : bases.map((b) => path.resolve(b, prefix || '.'));
    const inPlugin = dirs.some((d) => keys.includes(pathKey(path.resolve(d)))) || (at && fwd.some((r) => at.endsWith(r)));
    if (inPlugin) out.push({ name, rest: rest.trim() });
  };
  // A path in quotes is one word, spaces included; the rest of the command is read with the quoted parts blanked.
  const restAfter = (end) => (c.slice(end).match(/^["']?((?:\s+[^;&|]*)?)/) || [])[1] || '';
  for (const q of c.matchAll(/"[^"]*"|'[^']*'/g)) {
    const m = q[0].slice(1, -1).match(new RegExp(`^(.*?)${SCRIPT.source}$`));
    if (m) consider(m[1], m[3], restAfter(q.index + q[0].length));
  }
  const blank = c.replace(/"[^"]*"|'[^']*'/g, (s) => ' '.repeat(s.length));
  for (const m of blank.matchAll(new RegExp(`([^\\s;&|()\`]*?)${SCRIPT.source}`, 'g'))) consider(m[1], m[3], restAfter(m.index + m[0].length));
  return out;
}

// Code given to node -e that changes files or runs other commands (a read-only agent's own rule; editShell holds
// the writes for every session).
const NODE_CHANGES = /\b(?:rm|unlink|mkdir|rmdir|rename|copyFile|cp|symlink|link|truncate|chmod|chown|utimes|write|writeFile|appendFile)(?:Sync)?\s*\(|\bcreateWriteStream\b|\bchild_process\b/;

// Why a command would write, for a read-only agent, or null. Also catches what the edit checks below catch for
// everyone (`node -e` writing files, a scratch script that writes).
export function readOnlyWrite(cmd, { cwd = process.cwd(), root = null, checkouts = [], exempt = [] } = {}) {
  const c = String(cmd || '');
  // Write patterns read the command without its quoted text, so a search (rg "nx g ") is not a write.
  const u = unquoted(c);
  if (isWriteShell(u)) return 'this shell command writes';
  const edit = editShell(c);
  if (edit) return `${edit} writes files`;
  if (inlineCode(c, 'node', '-e|--eval|-p|--print|-pe').some((x) => NODE_CHANGES.test(x))) return 'node changing files';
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
    if (name === 'ready' && words.includes('reviewed')) return '`ready.mjs reviewed` writes the plan';
  }
  // The plugin's scripts were judged above, by name.
  const script = scriptRun(c, cwd, root, { exempt: [...exempt, PLUGIN_ROOT], checkouts });
  if (script) return `${script} writes files`;
  return null;
}

// Shell commands that edit source files in place, which the per-file format and lint hook never sees: sed or perl
// in place, and a node or python script that writes files. Both sessions of one delivery edited this way (and python
// is often missing on Windows). The kind of edit, or null.
const EDIT_SHELL = [
  [SED_I, 'sed -i'], [PERL_I, 'perl -i'],
];
const NODE_WRITES = /\b(writeFileSync|appendFileSync|writeFile|appendFile|renameSync|copyFileSync)\b/;
const PY_WRITES = /\bopen\([^)]*['"][wa]\+?['"]|\.write_text\(|\.write_bytes\(/;
// The code a `node -e` / `python -c` call runs (its quoted argument) or a heredoc fed to `node -` / `python -`, so a
// word in a later command (`; grep writeFileSync`, a commit message) is not taken for the script.
function inlineCode(cmd, interp, flags) {
  const out = [];
  const q = `("((?:[^"\\\\]|\\\\.)*)"|'([^']*)')`;
  for (const m of cmd.matchAll(new RegExp(`(?:^|[;&|(\\s])${interp}\\s+(?:[^;&|]*?\\s)?(?:${flags})\\s+${q}`, 'g'))) out.push(m[2] ?? m[3] ?? '');
  const h = cmd.match(new RegExp(`(?:^|[;&|(\\s])${interp}\\s+-\\s*<<-?\\s*['"]?(\\w+)['"]?\\n([\\s\\S]*?)\\n\\1(\\n|$)`));
  if (h) out.push(h[2]);
  return out;
}
// A script file written only to edit others (split-chat.mjs, java-packages.mjs): it runs with `node <file>`, which
// the shell check above cannot see into, so the script itself is caught when it is written. True when the file is a
// script whose text writes files.
const SCRIPT_FILE = /\.(mjs|cjs|js|ts|py)$/i;
const WRITES_FILES = /\b(writeFileSync|appendFileSync|writeFile|appendFile|renameSync|copyFileSync|write_text|write_bytes)\b|\bopen\([^)]*['"][wa]\+?['"]/;
export function editScript(file, content) {
  return SCRIPT_FILE.test(file || '') && WRITES_FILES.test(content || '');
}

export function editShell(cmd) {
  const c = String(cmd || '');
  const hit = EDIT_SHELL.find(([rx]) => rx.test(c));
  if (hit) return hit[1];
  if (inlineCode(c, 'node', '-e|--eval|-p|--print').some((x) => NODE_WRITES.test(x))) return 'node writing files';
  if (inlineCode(c, 'python3?', '-c').some((x) => PY_WRITES.test(x))) return 'python writing files';
  return null;
}

// A path a session writes for itself: outside every checkout of the repository (and outside the plugins), the
// system's temporary folder included, or in a folder named tmp, temp or scratch. A file name such as clean-tmp.mjs or
// temp-files.ts is project code, and so is a sibling worktree's source.
// Compared as pathKey: on Windows a session can spell the checkout c:\dev while git says C:\Dev.
export function isScratch(abs, checkouts = [], exempt = [], platform = process.platform) {
  const a = pathKey(abs, platform);
  const under = (d) => { const k = pathKey(d, platform); return a === k || a.startsWith(k.endsWith(path.sep) ? k : k + path.sep); };
  if (exempt.some(under)) return false;
  const home = checkouts.find(under);
  if (!home) return true;
  return a.slice(pathKey(home, platform).length).split(path.sep).filter(Boolean).slice(0, -1).some((seg) => /^(\.?tmp|temp|scratch)$/i.test(seg));
}

// The reason a session gives for editing by script, which lets that one command or script through: the env
// assignment ZF_EDIT_REASON="..." in front of the command, or a `zf-edit-reason: ...` comment in the script. Turning a
// command away only once let every later one through with no reason, and the sessions took that as leave.
export const REASON = /\bZF_EDIT_REASON=("[^"]{8,}"|'[^']{8,}'|\S{8,})/;
export const SCRIPT_REASON = /zf-edit-reason:\s*\S.{6,}/i;

const EXEMPT = () => [PLUGIN_ROOT, path.join(os.homedir(), '.claude'), path.join(os.homedir(), '.codex')];
// Every checkout of the repository (main and linked worktrees): a session in one may run or write another's code.
function checkoutsOf(root) {
  if (!root) return [];
  try { return [...new Set([root, ...allCheckouts(mainCheckoutRoot(root))].map((p) => path.resolve(p)))]; } catch { return [root]; }
}

// A `node <file>` or `python <file>` command that runs a script that writes files, from outside the project or under a
// scratch name inside it (the plugins' own scripts and the project's tools are left alone). The script path, or null.
export function scriptRun(cmd, cwd, root, { exempt = [], checkouts = root ? [root] : [] } = {}) {
  for (const m of String(cmd || '').matchAll(/(?:^|[;&|(\s])(?:node|python3?|bun|deno\s+run|tsx|ts-node)\s+(?:-[\w-]+(?:=\S+)?\s+)*("[^"]+"|'[^']+'|[^\s;&|]+\.(?:mjs|cjs|js|ts|py))/g)) {
    const file = path.resolve(cwd, m[1].replace(/^["']|["']$/g, ''));
    if (/[\\/]node_modules[\\/]/.test(file) || !isScratch(file, checkouts, exempt)) continue;
    let text = '';
    try { const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(200000); const n = fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd); text = buf.subarray(0, n).toString('utf8'); } catch { continue; }
    if (WRITES_FILES.test(text) && !SCRIPT_REASON.test(text)) return file;
  }
  return null;
}

// The reminder for a hand-written file that a generator creates, or null. Asked once per file and session:
// a second Write of the same path goes through, so a generator that does not fit never blocks the work.
export function generatorReminder(root, config, abs, key) {
  const rel = path.relative(root, abs).split(path.sep).join('/');
  if (rel.startsWith('..') || fs.existsSync(abs)) return null;
  const g = generatorCreating(config, rel, matches);
  if (!g) return null;
  if (bumpCounter('generator', `${key}-${rel}`) > 1) return null;
  return `${rel} is the kind of file the "${g.name}" generator creates. Run it instead of writing the file by hand: preview with \`${g.command}${g.dryRun ? ` ${g.dryRun}` : ' --dry-run'}\`, then run it for real, and edit only what it does not cover. If this generator does not fit this file, write it again and say why in your report.`;
}

// The worktree a session is isolated in, or null: a linked worktree under .claude/worktrees, or one the plugin set
// up anywhere else (worktree.dir, or another agent's worktree prepared with wt.mjs setup). A worktree made by hand
// and only given ports (adopted) is not isolated.
export function worktreeRoot(p) {
  const m = p.split(path.sep).join('/').match(/^(.*\/\.claude\/worktrees\/[^/]+)/);
  if (m) return m[1].split('/').join(path.sep);
  const top = linkedWorktreeOf(p);
  if (!top) return null;
  try {
    const slot = JSON.parse(fs.readFileSync(path.join(top, '.zf-slot'), 'utf8'));
    return slot.adopted ? null : top;
  } catch { return null; }
}

if (isMain(import.meta.url)) {
  const input = readInput();
  const tool = input.tool_name;
  const cwd = input.cwd || process.cwd();
  const agent = agentName(input);

  if (READ_ONLY_AGENTS.includes(agent)) {
    if (WRITE_TOOLS.includes(tool)) deny(`The ${agent} agent is read-only. Report the change as a finding instead of making it.`);
    if (tool === 'Bash') {
      let root = null;
      try { ({ root } = loadConfig(cwd)); } catch {}
      const why = readOnlyWrite(input.tool_input?.command, { cwd, root, checkouts: checkoutsOf(root), exempt: EXEMPT() });
      if (why) deny(`The ${agent} agent is read-only; ${why}. Use read-only commands: git diff, git log, git show, cat, grep, the project's test, lint and check scripts without --fix, --write or --update, through npx or dlx only ${READ_ONLY_TOOLS.join(', ')}, and the plugin's read-only scripts (${READ_ONLY_SCRIPTS.join(', ')}).`);
    }
    process.exit(0);
  }

  if (tool === 'Bash') {
    const cmd = input.tool_input?.command;
    let root = null, configured = false;
    try { ({ root, configured } = loadConfig(cwd)); } catch {}
    // Every time, until the command carries its reason: a second try with no reason is the same edit.
    if (configured && !REASON.test(cmd || '')) {
      const kind = editShell(cmd);
      if (kind) deny(`Edit files with the Edit and Write tools, not with ${kind}: the format and lint hook checks only what those tools write (base rule 6). If the edit tools really cannot make this change (hundreds of files, a binary, a generated set), put the reason in front of the command, ZF_EDIT_REASON="<why the edit tools cannot do it>" <command>, say it in your report, then run the project's lint on every file it changed.`);
      const script = scriptRun(cmd, cwd, root, { exempt: EXEMPT(), checkouts: checkoutsOf(root) });
      if (script) deny(`${script} writes files, and running it edits the project where the format and lint hook never looks (base rule 6). Make the edits with the Edit and Write tools instead. If a script really is the way, add a comment "zf-edit-reason: <why>" to it or put ZF_EDIT_REASON="<why>" in front of the command, say it in your report, then run the project's lint on every file it changed.`);
    }
  }
  // A helper script that writes files, outside the project or in a scratch name inside it, until it says why.
  if (tool === 'Write' && editScript(input.tool_input?.file_path, input.tool_input?.content) && !SCRIPT_REASON.test(input.tool_input?.content || '')) {
    let root = null, configured = false;
    try { ({ root, configured } = loadConfig(cwd)); } catch {}
    const abs = path.resolve(cwd, input.tool_input.file_path);
    if (configured && isScratch(abs, checkoutsOf(root), EXEMPT())) {
      deny(`This script writes files, and running it would edit the project where the format and lint hook never looks (base rule 6). Make the edits with the Edit and Write tools instead. If a script really is the way (hundreds of files, a generated set), add a comment "zf-edit-reason: <why the edit tools cannot do it>" to it, say it in your report, then run the project's lint on every file it changed.`);
    }
  }
  if (!WRITE_TOOLS.includes(tool)) process.exit(0);
  // One call can write several files (a Codex apply_patch): each one is checked.
  for (const target of input.files) checkWrite(input, tool, cwd, agent, path.resolve(cwd, target));
  process.exit(0);
}

// True when `top` is a checkout on branch delivery/<id> and the writing session's own checkout `own` holds the open
// plan of <id> (.zero-friction/deliveries/<id>/plan.md): the session that runs that delivery, not any isolated
// session or agent while the plan exists somewhere.
export function openDeliveryWorktree(top, own) {
  const branch = tryGit(['branch', '--show-current'], top) || '';
  const m = branch.match(/^delivery\/([A-Za-z0-9][A-Za-z0-9._-]*)$/);
  if (!m || !own) return false;
  return fs.existsSync(path.join(own, DELIVERIES, m[1], 'plan.md'));
}

function checkWrite(input, tool, cwd, agent, abs) {
  // paths.frozen: files that must not change once they exist (a released version's guide). New files are fine.
  try {
    const { root, configured, config } = loadConfig(cwd);
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (configured && !rel.startsWith('..') && fs.existsSync(abs) && isFrozen(config, rel)) deny(`${rel} is frozen (paths.frozen): it belongs to a version already released. Put the change in the current version's file instead; if this file really must change, the person edits paths.frozen first.`);
  } catch { /* a broken config never blocks a write */ }
  if (tool === 'Write') {
    try {
      const { root, configured, config } = loadConfig(cwd);
      const msg = configured && generatorReminder(root, config, abs, `${input.session_id || 'nosession'}-${input.agent_id || 'main'}`);
      if (msg) deny(msg);
    } catch { /* a broken config never blocks a write */ }
  }
  const wt = worktreeRoot(cwd);
  if (wt) {
    const rel = path.relative(wt, abs);
    // The delivery folders of the repository's checkouts are the shared state channel: the plan lives in the checkout
    // the work happens in (the main checkout or a linked worktree, such as an issue's own), and block agents may write
    // their block file there.
    const mainRoot = mainCheckoutRoot(wt);
    const target = checkoutOf(abs);
    if (target && pathKey(target.main) === pathKey(mainRoot)) {
      const shared = path.relative(path.join(target.top, '.zero-friction', 'deliveries'), abs);
      if (!shared.startsWith('..') && !path.isAbsolute(shared)) return;
      // The run-delivery fix round works in the delivery worktree (branch delivery/<id>) from a session that may run
      // in another worktree of the same repository: allowed when that delivery's plan is in the session's own
      // checkout, never for a block implementer (it writes only in its own worktree).
      if (agent !== 'implementer' && openDeliveryWorktree(target.top, wt)) return;
    }
    if (rel.startsWith('..') || path.isAbsolute(rel)) deny(`This session works in the worktree ${wt}. Writing to ${abs} would change another checkout; write inside the worktree.`);
    return;
  }
  if (agent === 'implementer') {
    let protect = false;
    try { protect = !!loadConfig(cwd).config.protectMainCheckout; } catch {}
    if (protect) deny('The implementer writes only inside its worktree (protectMainCheckout is on). Run it with worktree isolation.');
  }
}
