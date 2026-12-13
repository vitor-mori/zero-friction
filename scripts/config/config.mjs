#!/usr/bin/env node
// Reads .zero-friction/config.json resolved over the template, so skills never parse the raw JSON.
//   config.mjs get [<key.path>]     value of a key (objects and lists as JSON, strings as is)
//   config.mjs for <file>           the file's project, stack skills, commands and sizing
//   config.mjs projects             the projects list
// Exit codes: 0 found, 1 key not found, 2 usage. Prints "not set up" to stderr when the project has no config.
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, configFor } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';

export function getKey(config, key) {
  if (!key) return config;
  let v = config;
  for (const part of key.split('.')) {
    if (v === null || typeof v !== 'object') return undefined;
    v = Array.isArray(v) && /^\d+$/.test(part) ? v[Number(part)] : v[part];
  }
  return v;
}

const print = (v) => console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2));
  const [cmd, arg] = _;
  const { root, configured, config } = loadConfig(flags.root || process.cwd());
  if (!configured) process.stderr.write('zero-friction is not set up in this project; values are the template defaults.\n');
  if (cmd === 'get') {
    const v = getKey(config, arg);
    if (v === undefined) { console.error(`No key ${arg}`); process.exit(1); }
    print(v);
  } else if (cmd === 'for') {
    if (!arg) { console.error('Usage: config.mjs for <file>'); process.exit(2); }
    const rel = path.relative(root, path.resolve(process.cwd(), arg)).split(path.sep).join('/');
    print(configFor(config, rel, matches));
  } else if (cmd === 'projects') print(config.projects);
  else { console.error('Usage: config.mjs get [<key>] | for <file> | projects'); process.exit(2); }
}
