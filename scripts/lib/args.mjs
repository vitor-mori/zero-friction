import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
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
export function isMain(metaUrl) {
  try { return fs.realpathSync(fileURLToPath(metaUrl)) === fs.realpathSync(process.argv[1]); } catch { return false; }
}
