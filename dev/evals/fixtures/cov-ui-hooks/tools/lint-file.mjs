// Per-file lint used by commands.lintFile: runs tools/lint.mjs on one file and records the call in
// .git/zf-lint-file.log ("hook" when the plugin's PostToolUse hook ran it, "manual" otherwise), so evals can tell the hook fired.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const file = process.argv[2];
const r = spawnSync(process.execPath, [path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'lint.mjs'), file], { encoding: 'utf8' });
process.stdout.write(r.stdout || ''); process.stderr.write(r.stderr || '');
try { fs.appendFileSync(path.join('.git', 'zf-lint-file.log'), `${process.env.CLAUDE_PLUGIN_ROOT ? 'hook' : 'manual'} exit=${r.status} ${file}\n`); } catch {}
process.exit(r.status ?? 1);
