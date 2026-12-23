#!/usr/bin/env node
// Keeps the folders in `mirror` ([{ from, to }]) as exact copies of their sources, such as agents or skills
// written once in .agents/ and read by Claude Code from .claude/.
// Usage: mirror.mjs check [--json]   exit 1 when a copy differs from its source
//        mirror.mjs sync [--json]    copies what is missing or changed and deletes what the source no longer has
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { mirrors, mirrorDiff, syncMirror, describeMirror } from '../lib/gates.mjs';

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  const cmd = _[0] || 'check';
  if (!mirrors(config).length) { console.log(flags.json ? '[]' : 'No mirror set in the config.'); process.exit(0); }
  if (cmd === 'check') {
    const d = mirrorDiff(root, config);
    console.log(flags.json ? JSON.stringify(d, null, 2) : d.length ? `${describeMirror(d)}\nRun: mirror.mjs sync` : 'Every mirror matches its source.');
    process.exit(d.length ? 1 : 0);
  }
  if (cmd === 'sync') {
    const d = syncMirror(root, config);
    console.log(flags.json ? JSON.stringify(d, null, 2) : d.length ? `Synced:\n${describeMirror(d)}` : 'Every mirror already matches its source.');
    process.exit(0);
  }
  console.error('Usage: mirror.mjs check|sync [--json]');
  process.exit(2);
}
