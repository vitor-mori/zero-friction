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
  const direct = new RegExp(`(?:\\$\\{?CLAUDE_PLUGIN_ROOT\\}?|\\$\\{?PLUGIN_ROOT\\}?|${escaped})/((?:scripts|hooks|workflows)/[\\w./-]+?\\.m?js)\\b`).exec(cmd);
  let rel = direct?.[1];
  if (!rel) {
    const zf = /\.zero-friction\/bin\/zf\.mjs["']?\s+([\w./-]+)/.exec(cmd);
    if (zf) rel = ZF_ALIASES[zf[1]] ? `scripts/${ZF_ALIASES[zf[1]]}` : /\.mjs$/.test(zf[1]) ? `scripts/${zf[1].replace(/^scripts\//, '')}` : null;
  }
  return rel && fs.existsSync(path.join(root, rel)) ? rel : null;
}

// { kind, signature } for a failed call's error text, or null when there is nothing to record.
export function classifyFailure(error) {
  const text = String(error || '');
  if (!text.trim() || STACK.test(text)) return null;
  const code = (/\bexit(?:ed with)? code:?\s*(\d+)/i.exec(text) || [])[1];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^exit(?:ed with)? code/i.test(l));
  const usage = lines.find((l) => USAGE.test(l));
  if (usage) return { kind: 'usage', signature: usage, code };
  if (!lines.length) return null;
  return { kind: 'exit', signature: `${lines[0]}${code ? ` (exit ${code})` : ''}`, code };
}
