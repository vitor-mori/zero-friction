// Reading a shell command the way the guard needs: without its quoted text, its package manager calls, the plugin
// scripts it runs, and the inline code it hands to node or python.
import path from 'node:path';
import { pathKey } from '../../scripts/lib/hookio.mjs';
import { PLUGIN_ROOT } from '../../scripts/lib/config.mjs';

// Flags of a package manager that take the next word as their value (npm's -w names a workspace; pnpm's is a switch).
const PM_VALUE_FLAGS = ['--filter', '-F', '--dir', '-C', '--workspace', '--prefix', '--cwd', '--loglevel', '--reporter'];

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

// The folders a command changes into (cd, pushd), resolved from cwd, for scripts named relative to them.
function cdTargets(cmd, cwd) {
  const out = [];
  for (const m of String(cmd || '').matchAll(/(?:^|[;&|(\s])(?:cd|pushd)\s+(?:\/d\s+)?("[^"]+"|'[^']+'|[^\s;&|]+)/gi)) {
    const dir = m[1].replace(/^["']|["']$/g, '').replace(/\$\{?CLAUDE_PLUGIN_ROOT\}?/g, process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT);
    out.push(path.resolve(cwd, dir));
  }
  return out;
}

// The plugin's scripts a command runs: { folder, name, rest }, wherever the path is spelled from (absolute, through
// ${CLAUDE_PLUGIN_ROOT}, or relative to the working folder or a folder the command changes into).
export function pluginScripts(cmd, cwd = process.cwd()) {
  const c = String(cmd || '');
  const roots = [PLUGIN_ROOT, process.env.CLAUDE_PLUGIN_ROOT].filter(Boolean);
  const keys = roots.map((r) => pathKey(path.resolve(r)));
  const fwd = roots.map((r) => r.split('\\').join('/'));
  const bases = [cwd, ...cdTargets(c, cwd)];
  const out = [];
  const SCRIPT = /(?<![\w.-])scripts[\\/]([\w-]+)[\\/]([\w-]+)\.mjs\b/;
  const consider = (prefixRaw, folder, name, rest) => {
    const prefix = prefixRaw.replace(/\$\{?CLAUDE_PLUGIN_ROOT\}?/g, process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT);
    const at = prefix.split('\\').join('/').replace(/\/+$/, '');
    const dirs = path.isAbsolute(prefix) || /^[A-Za-z]:[\\/]/.test(prefix) ? [prefix] : bases.map((b) => path.resolve(b, prefix || '.'));
    const inPlugin = dirs.some((d) => keys.includes(pathKey(path.resolve(d)))) || (at && fwd.some((r) => at.endsWith(r)));
    if (inPlugin) out.push({ folder, name, rest: rest.trim() });
  };
  // A path in quotes is one word, spaces included; the rest of the command is read with the quoted parts blanked.
  const restAfter = (end) => (c.slice(end).match(/^["']?((?:\s+[^;&|]*)?)/) || [])[1] || '';
  for (const q of c.matchAll(/"[^"]*"|'[^']*'/g)) {
    const m = q[0].slice(1, -1).match(new RegExp(`^(.*?)${SCRIPT.source}$`));
    if (m) consider(m[1], m[2], m[3], restAfter(q.index + q[0].length));
  }
  const blank = c.replace(/"[^"]*"|'[^']*'/g, (s) => ' '.repeat(s.length));
  for (const m of blank.matchAll(new RegExp(`([^\\s;&|()\`]*?)${SCRIPT.source}`, 'g'))) consider(m[1], m[2], m[3], restAfter(m.index + m[0].length));
  return out;
}

// The code a `node -e` / `python -c` call runs (its quoted argument) or a heredoc fed to `node -` / `python -`, so a
// word in a later command (`; grep writeFileSync`, a commit message) is not taken for the script.
export function inlineCode(cmd, interp, flags) {
  const out = [];
  const q = `("((?:[^"\\\\]|\\\\.)*)"|'([^']*)')`;
  for (const m of cmd.matchAll(new RegExp(`(?:^|[;&|(\\s])${interp}\\s+(?:[^;&|]*?\\s)?(?:${flags})\\s+${q}`, 'g'))) out.push(m[2] ?? m[3] ?? '');
  const h = cmd.match(new RegExp(`(?:^|[;&|(\\s])${interp}\\s+-\\s*<<-?\\s*['"]?(\\w+)['"]?\\n([\\s\\S]*?)\\n\\1(\\n|$)`));
  if (h) out.push(h[2]);
  return out;
}
