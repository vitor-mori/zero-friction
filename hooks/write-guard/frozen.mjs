// paths.frozen: files that must not change once they exist (a released version's guide). New files are fine.
import fs from 'node:fs';
import path from 'node:path';
import { deny } from '../../scripts/lib/hookio.mjs';
import { loadConfig } from '../../scripts/lib/config.mjs';
import { isFrozen } from '../../scripts/lib/gates.mjs';

export function frozenRule(cwd, abs) {
  try {
    const { root, configured, config } = loadConfig(cwd);
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (configured && !rel.startsWith('..') && fs.existsSync(abs) && isFrozen(config, rel)) deny(`${rel} is frozen (paths.frozen): it belongs to a version already released. Put the change in the current version's file instead; if this file really must change, the person edits paths.frozen first.`);
  } catch { /* a broken config never blocks a write */ }
}
