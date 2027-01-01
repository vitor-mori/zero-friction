import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { watchCrashes } from '../telemetry/telemetry/record.mjs';
// Tiny argv parser: positionals plus --flag and --key value (or --key=value).
export function parseArgs(argv = process.argv.slice(2), booleans = []) {
  const flags = {}; const _ = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split(/=(.*)/s);
      if (v !== undefined) flags[k] = v;
      else if (booleans.includes(k) || i + 1 >= argv.length || argv[i + 1].startsWith('--')) flags[k] = true;
      else flags[k] = argv[++i];
    } else _.push(a);
  }
  return { _, flags };
}
export function list(v) { return v === undefined || v === true ? [] : String(v).split(',').map((s) => s.trim()).filter(Boolean); }

// True when the module is the script node was started with (works through symlinks).
// --help or -h never runs the script: it prints the comment at the top of the file (its usage) and exits 0. A session
// once ran `push.mjs --help` to read the usage, and the push went out.
export function isMain(metaUrl) {
  let main = false;
  try { main = fs.realpathSync(fileURLToPath(metaUrl)) === fs.realpathSync(process.argv[1]); } catch { return false; }
  if (main && wantsHelp(process.argv.slice(2))) {
    process.stdout.write(`${usageOf(fs.readFileSync(fileURLToPath(metaUrl), 'utf8')) || 'No usage written at the top of this script.'}\n`);
    process.exit(0);
  }
  // A crash of the script is recorded for the opt-in failure report; nothing changes when reports are off.
  if (main) watchCrashes(fileURLToPath(metaUrl));
  return main;
}

// --help or -h among the arguments, before a `--` that hands the rest to another command.
export function wantsHelp(argv) {
  const end = argv.indexOf('--');
  return (end < 0 ? argv : argv.slice(0, end)).some((a) => a === '--help' || a === '-h');
}

// The leading // comment of a script (after a shebang), without the slashes.
export function usageOf(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!out.length && line.startsWith('#!')) continue;
    const m = line.match(/^\s*\/\/ ?(.*)$/);
    if (!m) { if (out.length || line.trim()) break; continue; }
    out.push(m[1]);
  }
  return out.join('\n').trim();
}
