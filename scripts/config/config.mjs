#!/usr/bin/env node
// Reads .zero-friction/config.json resolved over the template, so skills never parse the raw JSON.
//   config.mjs get [<key.path>]     value of a key (objects and lists as JSON, strings as is)
//   config.mjs for <file>           the file's project, stack skills, commands, sizing, generators and specs
//   config.mjs projects             the projects list
//   config.mjs validate [--json]    checks the project's own file against scripts/config/templates/config.schema.json
// Exit codes: 0 found or valid, 1 key not found or invalid, 2 usage. Prints "not set up" to stderr when the project has no config.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, configFor, PLUGIN_ROOT } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { validate } from '../lib/schema.mjs';

export function getKey(config, key) {
  if (!key) return config;
  let v = config;
  for (const part of key.split('.')) {
    if (v === null || typeof v !== 'object') return undefined;
    v = Array.isArray(v) && /^\d+$/.test(part) ? v[Number(part)] : v[part];
  }
  return v;
}

// Errors break a hook or a skill; warnings are older fields or settings that do nothing.
export function validateConfig(root, raw) {
  const schema = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'scripts', 'config', 'templates', 'config.schema.json'), 'utf8'));
  const errors = validate(schema, raw);
  const warnings = [];
  if (raw.paths?.deliveries && raw.paths.deliveries.replace(/\/+$/, '') !== '.zero-friction/deliveries') warnings.push(`paths.deliveries is no longer read; plans always live in .zero-friction/deliveries (${raw.paths.deliveries} is ignored)`);
  if (raw.projectType) warnings.push('projectType is an older field; projects[].type replaces it');
  if (raw.orchestration?.workflowMinBlocks !== undefined || raw.orchestration?.workflowMinRequests !== undefined) warnings.push('orchestration.workflowMinBlocks/workflowMinRequests are older fields; they are read as mode "auto" with minIndependentBlocks');
  if (typeof raw.commands?.fullCheck === 'string') warnings.push('commands.fullCheck is one string; a list of { name, run } lets each check be reported by name');
  if (raw.designSystem?.source || raw.designSystem?.tokensFile) warnings.push('designSystem.source/tokensFile are older fields; designSystem.sources replaces them');
  for (const p of raw.projects || []) if (p.path && !fs.existsSync(path.join(root, p.path))) warnings.push(`projects: ${p.name || p.path} points to ${p.path}, which does not exist`);
  const tags = new Set((raw.projects || []).flatMap((p) => p.tags || []));
  for (const t of Object.keys(raw.tagRules || {})) if (!tags.has(t)) warnings.push(`tagRules.${t}: no project has this tag`);
  return { errors, warnings };
}

const print = (v) => console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const [cmd, arg] = _;
  let loaded;
  try { loaded = loadConfig(flags.root || process.cwd()); } catch (e) { console.error(`error: ${e.message}`); process.exit(1); }
  const { root, configured, config } = loaded;
  if (!configured) process.stderr.write('zero-friction is not set up in this project; values are the template defaults.\n');
  if (cmd === 'get') {
    const v = getKey(config, arg);
    if (v === undefined) { console.error(`No key ${arg}`); process.exit(1); }
    print(v);
  } else if (cmd === 'for') {
    if (!arg) { console.error('Usage: config.mjs for <file>'); process.exit(2); }
    const rel = path.relative(root, path.resolve(process.cwd(), arg)).split(path.sep).join('/');
    print(configFor(config, rel, matches, root));
  } else if (cmd === 'projects') print(config.projects);
  else if (cmd === 'validate') {
    if (!configured) { console.error('No .zero-friction/config.json to validate.'); process.exit(1); }
    const file = path.join(root, '.zero-friction', 'config.json');
    const r = validateConfig(root, JSON.parse(fs.readFileSync(file, 'utf8')));
    if (flags.json) print(r);
    else {
      for (const e of r.errors) console.log(`error: ${e}`);
      for (const w of r.warnings) console.log(`warning: ${w}`);
      if (!r.errors.length && !r.warnings.length) console.log('config is valid');
    }
    process.exit(r.errors.length ? 1 : 0);
  } else { console.error('Usage: config.mjs get [<key>] | for <file> | projects | validate [--json]'); process.exit(2); }
}
