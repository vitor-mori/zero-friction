// A failed shell call, read for a failure of the plugin: which plugin script it ran, and whether the script refused
// how it was called (usage) or ended with another error (exit). A crash is left out: the script's own crash monitor
// (record.mjs watchCrashes) already recorded it, with its frames.
import fs from 'node:fs';
import path from 'node:path';
import { PLUGIN_ROOT } from './record.mjs';

// zf.mjs's short names, read from the template so the two never drift.
export const ZF_ALIASES = (() => {
  try {
    const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'scripts', 'setup', 'templates', 'zf.mjs'), 'utf8');
    const m = text.match(/const ALIASES = (\{[^}]*\})/);
    return m ? JSON.parse(m[1].replace(/'/g, '"').replace(/([{,]\s*)(\w+):/g, '$1"$2":')) : {};
  } catch { return {}; }
})();

const USAGE = /\b(?:usage:|missing --|missing argument|unknown (?:option|flag|command|subcommand)|pass --|must be (?:one of|a |an )|is required|expects? (?:a|an|one)|not a valid|invalid (?:option|argument|value))/i;
const STACK = /^\s*at .+:\d+:\d+\)?\s*$/m;

// The plugin file a command runs, relative to the plugin, or null. Reads ${CLAUDE_PLUGIN_ROOT}/..., the plugin's
// own folder written out, and .zero-friction/bin/zf.mjs with a short name or a folder/script path.
export function pluginScriptOf(command, root = PLUGIN_ROOT) {
  const cmd = String(command || '').replace(/\\/g, '/');
  const r = String(root).replace(/\\/g, '/').replace(/\/+$/, '');
  const escaped = r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const flags = process.platform === 'win32' || process.platform === 'darwin' ? 'i' : '';
  const direct = new RegExp(`(?:\\$\\{?CLAUDE_PLUGIN_ROOT\\}?|\\$\\{?PLUGIN_ROOT\\}?|${escaped})/((?:scripts|hooks|workflows)/[\\w./-]+?\\.m?js)\\b`, flags).exec(cmd);
  let rel = direct?.[1];
  if (!rel) {
    const zf = /\.zero-friction\/bin\/zf\.mjs["']?\s+([\w./-]+)/.exec(cmd);
    if (zf) rel = ZF_ALIASES[zf[1]] ? `scripts/${ZF_ALIASES[zf[1]]}` : /\.mjs$/.test(zf[1]) ? `scripts/${zf[1].replace(/^scripts\//, '')}` : null;
  }
  return rel && fs.existsSync(path.join(root, rel)) ? rel : null;
}

// True when the command runs the plugin script alone: a cd before it is fine, another program chained around it is
// not, because its output would then be read as the script's.
export function runsAlone(command) {
  const parts = String(command || '').replace(/'[^']*'|"[^"]*"/g, 'Q').split(/&&|\|\||;|\||\n/).map((p) => p.trim()).filter(Boolean);
  return parts.filter((p) => !/^cd\s/.test(p) && !/^(?:export\s+)?\w+=\S*$/.test(p)).length === 1;
}

// { kind, signature } for a failed call's error text, or null when there is nothing to record. Only the first line
// counts: the plugin's refusals are one line, and a later line is another program's output the script passed on.
export function classifyFailure(error, command = '') {
  const text = String(error || '');
  if (!text.trim() || STACK.test(text)) return null;
  const code = (/\bexit(?:ed with)? code:?\s*(\d+)/i.exec(text) || [])[1];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^exit(?:ed with)? code/i.test(l));
  if (!lines.length) return null;
  if (USAGE.test(lines[0]) && (!command || runsAlone(command))) return { kind: 'usage', signature: lines[0], code };
  return { kind: 'exit', signature: `${lines[0]}${code ? ` (exit ${code})` : ''}`, code };
}
