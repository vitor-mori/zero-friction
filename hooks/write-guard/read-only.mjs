// The read-only rule: the reviewer and researcher agents cannot write, by the edit tools or by any shell command.
import { deny } from '../../scripts/lib/hookio.mjs';
import { loadConfig, PLUGIN_ROOT } from '../../scripts/lib/config.mjs';
import { isWriteShell } from './shell-writes.mjs';
import { unquoted, packageCalls, pluginScripts, inlineCode } from './command-parts.mjs';
import { editShell } from './edit-shell.mjs';
import { scriptRun, EXEMPT, checkoutsOf } from './scratch.mjs';
import { scratchWork, tempRoots } from './scratch-work.mjs';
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
export const READ_ONLY_SCRIPTS = ['reuse-scan', 'list-generators', 'reinvented', 'records', 'new-units', 'changed-lines', 'component-home', 'published', 'status', 'config', 'ready', 'detect-docs', 'commit-convention'];

const toolName = (pkg) => ({ '@biomejs/biome': 'biome', '@playwright/test': 'playwright', typescript: 'tsc' }[pkg] || pkg);

// Code given to node -e that changes files or runs other commands (a read-only agent's own rule; editShell holds
// the writes for every session).
const NODE_CHANGES = /\b(?:rm|unlink|mkdir|rmdir|rename|copyFile|cp|symlink|link|truncate|chmod|chown|utimes|write|writeFile|appendFile)(?:Sync)?\s*\(|\bcreateWriteStream\b|\bchild_process\b/;

// Why a command would write, for a read-only agent, or null. Also catches what the edit checks catch for everyone
// (`node -e` writing files, a scratch script that writes).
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
    if (name === 'ready' && (words.includes('reviewed') || words.includes('blocked'))) return `\`ready.mjs ${words.includes('reviewed') ? 'reviewed' : 'blocked'}\` writes the plan`;
  }
  // The plugin's scripts were judged above, by name.
  const script = scriptRun(c, cwd, root, { exempt: [...exempt, PLUGIN_ROOT], checkouts });
  if (script) return `${script} writes files`;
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
    if (why && !scratch) deny(`The ${agent} agent is read-only; ${why}. Use read-only commands: git diff, git log, git show, cat, grep, the project's test, lint and check scripts without --fix, --write or --update, through npx or dlx only ${READ_ONLY_TOOLS.join(', ')}, and the plugin's read-only scripts (${READ_ONLY_SCRIPTS.join(', ')}). To reproduce something, work on a copy in the system temp: \`cd /tmp/<folder> && <commands joined by &&>\`, with literal paths (no variables), naming no path in a checkout except as what cp or git clone copies from.`);
  }
  process.exit(0);
}
