// A new file in a place a registered generator creates is stopped once, with the generator's command.
import fs from 'node:fs';
import path from 'node:path';
import { deny, bumpCounter } from '../../scripts/lib/hookio.mjs';
import { loadConfig, generatorCreating } from '../../scripts/lib/config.mjs';
import { matches } from '../../scripts/lib/glob.mjs';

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

export function generatorRule(input, cwd, abs) {
  try {
    const { root, configured, config } = loadConfig(cwd);
    const msg = configured && generatorReminder(root, config, abs, `${input.session_id || 'nosession'}-${input.agent_id || 'main'}`);
    if (msg) deny(msg);
  } catch { /* a broken config never blocks a write */ }
}
