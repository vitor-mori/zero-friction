#!/usr/bin/env node
// Copies screenshots or videos into the delivery's evidence folder (.zero-friction/deliveries/<id>/evidence/, or
// <paths.evidence>/<id>/ when the config sets one) and updates its index.md.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, evidenceDir, evidenceKept } from '../lib/config.mjs';
import { validId } from '../lib/delivery.mjs';
import { relPosix } from '../lib/run.mjs';

export function collect(root, config, id, files, note = '') {
  if (!validId(id)) throw new Error(`Invalid id ${id}`);
  const dir = evidenceDir(root, config, id);
  fs.mkdirSync(dir, { recursive: true });
  const index = path.join(dir, 'index.md');
  if (!fs.existsSync(index)) fs.writeFileSync(index, `# Evidence: ${id}\n\n`);
  const copied = [];
  for (const f of files) {
    if (!fs.existsSync(f)) throw new Error(`File not found: ${f}`);
    const dest = path.join(dir, path.basename(f));
    fs.copyFileSync(f, dest);
    copied.push(relPosix(root, dest));
    const isImg = /\.(png|jpe?g|gif|webp)$/i.test(f);
    fs.appendFileSync(index, `${isImg ? '!' : ''}[${path.basename(f)}](${path.basename(f)})${note ? ` — ${note}` : ''}\n\n`);
  }
  return { dir: relPosix(root, dir), copied, kept: evidenceKept(root, config) };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const [id, ...files] = _;
  if (!id || !files.length) { console.error('Usage: collect.mjs <id> <file...> [--note "..."]'); process.exit(2); }
  try {
    const { root, config } = loadConfig();
    const r = collect(root, config, id, files, typeof flags.note === 'string' ? flags.note : '');
    console.log(flags.json ? JSON.stringify(r) : `${r.copied.length} file(s) in ${r.dir}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
