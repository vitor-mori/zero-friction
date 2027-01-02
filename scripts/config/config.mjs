#!/usr/bin/env node
// Reads the config resolved over three layers, so skills never parse the raw JSON: the plugin's template, the
// person's user file (every project on the machine) and the project's .zero-friction/config.json. Project wins.
//   config.mjs get [<key.path>] [--origin]   value of a key (objects and lists as JSON, strings as is); --origin adds the layer and file
//   config.mjs list [--origin] [--json]      every leaf key with its value (and layer)
//   config.mjs where [--json]                the three files and whether each exists
//   config.mjs set <key> <value> --user|--project   writes one file; the value is JSON when it parses, else a string,
//                                            kept as a string where the schema wants one; refused when it breaks the schema.
//                                            A key with dots or globs inside goes in brackets: 'commands.lintFile["**/*.ts"]',
//                                            or as a JSON list: '["commands","lintFile","**/*.ts"]' 
//   config.mjs unset <key> --user|--project
//   config.mjs for <file>                    the file's project, stack skills, commands, sizing, generators and specs
//   config.mjs projects                      the projects list
//   config.mjs validate [--json]             checks the project file and the user file against config.schema.json
//   config.mjs tidy [--write] [--json]       the project file's keys equal to the template's value (setup leaves them
//                                            out, so a later template change still reaches the project); --write removes them
// Exit codes: 0 found or valid, 1 key not found or invalid, 2 usage. Prints "not set up" to stderr when the project has no config.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, configFor, originOf, PLUGIN_ROOT, PROJECT_ONLY, userConfigFile, projectConfigFile, userIgnoredKeys, userMaySet, defaultConfig } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { validate } from '../lib/schema.mjs';

// A key path as a list of parts: dotted (a.b.c), with bracketed parts for keys that hold dots or globs
// (commands.formatFile["**/*.{ts,md}"], or [**/*.ts] unquoted), or a JSON list of parts.
export function keyParts(key) {
  const text = String(key);
  if (text.startsWith('[')) { try { const j = JSON.parse(text); if (Array.isArray(j) && j.length && j.every((x) => typeof x === 'string')) return j; } catch {} }
  const parts = [];
  let i = 0; let cur = '';
  while (i < text.length) {
    const ch = text[i];
    if (ch === '.') { if (cur) parts.push(cur); cur = ''; i++; continue; }
    if (ch === '[') {
      if (cur) parts.push(cur); cur = '';
      const q = text[i + 1];
      if (q === '"' || q === "'") {
        const end = text.indexOf(`${q}]`, i + 2);
        if (end < 0) throw new Error(`Unclosed ${q}] in key ${text}`);
        parts.push(text.slice(i + 2, end)); i = end + 2;
      } else {
        // Unquoted: up to the first ] that ends the key (followed by a dot, a bracket or nothing), so a glob with a
        // class inside ([jt]s) still reads whole.
        let end = -1;
        for (let k = i + 1; k < text.length; k++) if (text[k] === ']' && (k + 1 === text.length || text[k + 1] === '.' || text[k + 1] === '[')) { end = k; break; }
        if (end < 0) throw new Error(`Unclosed [ in key ${text}`);
        parts.push(text.slice(i + 1, end)); i = end + 1;
      }
      continue;
    }
    cur += ch; i++;
  }
  if (cur) parts.push(cur);
  return parts;
}

export function getKey(config, key) {
  if (!key) return config;
  let v = config;
  for (const part of keyParts(key)) {
    if (v === null || typeof v !== 'object') return undefined;
    v = Array.isArray(v) && /^\d+$/.test(part) ? v[Number(part)] : v[part];
  }
  return v;
}

// Errors break a hook or a skill; warnings are older fields or settings that do nothing.
export function validateConfig(root, fileRaw, { layer = 'project', userRaw } = {}) {
  const schema = loadSchema();
  const { raw, found: obsolete } = withoutObsolete(fileRaw);
  const errors = validate(schema, raw);
  const warnings = obsolete.map((k) => `${k} is no longer read; remove it`);
  if (layer === 'user') {
    // worktree.dir and worktree.portShift are read from the user file (lib/config.mjs USER_ALLOWED): only the other keys are named.
    for (const k of userIgnoredKeys(raw)) warnings.push(`${k} describes one project or a team rule and is ignored in the user file; set it in the project's .zero-friction/config.json`);
    return { errors, warnings };
  }
  // An empty string in the project file hides the person's own value: omit the key to inherit it.
  // An empty worktree.dir and a worktree.portShift of 0 are the exceptions: they inherit (lib/config.mjs composeConfig).
  for (const [k, v] of Object.entries(userRaw || {})) {
    if (PROJECT_ONLY.includes(k) || !v || typeof v !== 'object') continue;
    for (const [sub, uv] of Object.entries(v)) if (raw[k]?.[sub] === '' && uv !== '') warnings.push(`${k}.${sub} is empty in the project file, which hides your user value ${JSON.stringify(uv)}; remove the key to inherit it`);
  }
  if (raw.paths?.deliveries && raw.paths.deliveries.replace(/\/+$/, '') !== '.zero-friction/deliveries') warnings.push(`paths.deliveries is no longer read; plans always live in .zero-friction/deliveries (${raw.paths.deliveries} is ignored)`);
  if (raw.telemetry?.enabled === true) warnings.push('telemetry.enabled true in the project file is ignored: failure reports are each person\'s choice, in their user file (config.mjs set telemetry.enabled true --user); the project file can only turn them off');
  for (const k of ['via', 'endpoint']) if (raw.telemetry?.[k] !== undefined) warnings.push(`telemetry.${k} is read only from the user file; the project file can only set telemetry.enabled false`);
  if (raw.projectType) warnings.push('projectType is an older field; projects[].type replaces it');
  if (raw.tracker?.project !== undefined) warnings.push('tracker.project is not read; tracker.issuePattern names the issue keys (remove the key)');
  if (raw.orchestration?.workflowMinBlocks !== undefined || raw.orchestration?.workflowMinRequests !== undefined) warnings.push('orchestration.workflowMinBlocks/workflowMinRequests are older fields; they are read as mode "auto" with minIndependentBlocks');
  if (typeof raw.commands?.fullCheck === 'string') warnings.push('commands.fullCheck is one string; a list of { name, run } lets each check be reported by name');
  if (raw.designSystem?.source || raw.designSystem?.tokensFile) warnings.push('designSystem.source/tokensFile are older fields; designSystem.sources replaces them');
  for (const p of raw.projects || []) if (p.path && !fs.existsSync(path.join(root, p.path))) warnings.push(`projects: ${p.name || p.path} points to ${p.path}, which does not exist`);
  const tags = new Set((raw.projects || []).flatMap((p) => p.tags || []));
  for (const t of Object.keys(raw.tagRules || {})) if (!tags.has(t)) warnings.push(`tagRules.${t}: no project has this tag`);
  // serve.mjs starts playgrounds, Storybook and services by name: a name twice keeps its first entry, and a need
  // that names nothing stops the start.
  const servable = [...(raw.ui?.playgrounds || []), ...(raw.ui?.storybookUrl || raw.ui?.storybookStart ? [{ name: 'storybook' }] : []), ...(raw.ui?.services || [])].filter((u) => u && u.name);
  const names = servable.map((u) => u.name);
  for (const n of new Set(names.filter((n, i) => names.indexOf(n) !== i))) warnings.push(`ui: "${n}" names more than one playground, service or Storybook; serve.mjs uses the first`);
  for (const u of servable) for (const n of u.needs || []) if (!names.includes(n)) warnings.push(`ui: ${u.name} needs "${n}", which no playground or ui.services entry names`);
  let same = [];
  try { same = tidyKeys(raw, defaultConfig(), userRaw); } catch {}
  if (same.length) warnings.push(`${same.length} key(s) equal the template's value and hold a later template change back (${same.slice(0, 4).map((k) => k.key).join(', ')}${same.length > 4 ? ', …' : ''}); config.mjs tidy --write removes them`);
  return { errors, warnings };
}

// The project file's keys whose value is the template's: setup leaves them out (setting-up-projects, "a key equal
// to the template's stays out"), so a later change of the template still reaches the project; a session once wrote
// two node -e diffs to find them. Kept: $schema and version, commands (setup writes every key, empty ones included)
// and projects (the project's own list), telemetry (telemetry/consent.mjs reads the project file itself, and its
// enabled: false there is a veto whatever the template says), and a key the person's user file sets to another value,
// which the project value overrides. [{ key, parts, value }], leaves only (a list or an empty object is a leaf).
export const TIDY_KEEP = ['$schema', 'version', 'commands', 'projects', 'telemetry'];
export function tidyKeys(projectRaw, template, userRaw = {}) {
  const out = [];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const has = (o, parts) => parts.reduce((x, p) => (x && typeof x === 'object' && Object.prototype.hasOwnProperty.call(x, p) ? x[p] : undefined), o);
  const walk = (o, parts) => {
    for (const [k, v] of Object.entries(o || {})) {
      const here = [...parts, k];
      if (!parts.length && TIDY_KEEP.includes(k)) continue;
      if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) { walk(v, here); continue; }
      const t = has(template, here);
      if (t === undefined || !same(v, t)) continue;
      const u = has(userRaw, here);
      if (u !== undefined && !same(u, v)) continue;
      out.push({ key: here.map((p) => (/^[\w-]+$/.test(p) ? p : `[${JSON.stringify(p)}]`)).join('.').replace(/\.\[/g, '['), parts: here, value: v });
    }
  };
  walk(projectRaw, []);
  return out;
}

// The project file without the keys tidyKeys found; an object they leave empty goes too.
export function tidied(projectRaw, keys) {
  const copy = structuredClone(projectRaw || {});
  for (const { parts } of keys) {
    const chain = [copy];
    for (const p of parts.slice(0, -1)) chain.push(chain.at(-1)?.[p]);
    if (!chain.at(-1) || typeof chain.at(-1) !== 'object') continue;
    delete chain.at(-1)[parts.at(-1)];
    for (let i = parts.length - 1; i > 0; i--) {
      const o = chain[i];
      if (o && typeof o === 'object' && !Array.isArray(o) && !Object.keys(o).length) delete chain[i - 1][parts[i - 1]];
      else break;
    }
  }
  return copy;
}

export function setKey(obj, key, value) {
  const parts = Array.isArray(key) ? key : keyParts(key);
  let o = obj;
  for (const p of parts.slice(0, -1)) {
    if (o[p] === null || typeof o[p] !== 'object' || Array.isArray(o[p])) o[p] = {};
    o = o[p];
  }
  if (value === undefined) delete o[parts.at(-1)];
  else o[parts.at(-1)] = value;
  return obj;
}

// The value as JSON when it parses, else the text. With `want` (the schema at the key), a text the schema wants as a
// string stays one even when it reads as a number or true ("0012", "true" as a branch name).
export function parseValue(text, want) {
  let v;
  try { v = JSON.parse(text); } catch { return text; }
  if (want && typeof v !== 'string' && wantsString(want) && !acceptsType(want, v)) return String(text);
  return v;
}

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const types = (s) => (s ? (s.anyOf ? s.anyOf.flatMap(types) : s.enum ? [...new Set(s.enum.map(typeOf))] : [].concat(s.type || [])) : []);
const wantsString = (s) => types(s).includes('string');
const acceptsType = (s, v) => types(s).some((t) => t === typeOf(v) || (t === 'number' && typeof v === 'number'));

// The part of the schema that describes one key path, following local $refs, properties, additionalProperties and
// items; null when the schema does not say.
export function schemaAt(schema, parts, root = schema) {
  let s = schema;
  const deref = (x) => (x && x.$ref ? x.$ref.replace(/^#\//, '').split('/').reduce((o, k) => o?.[k], root) : x);
  for (const p of parts) {
    s = deref(s);
    if (!s) return null;
    const objectish = [s, ...(s.anyOf || []).map(deref)].find((x) => x && (x.properties?.[p] || (x.additionalProperties && typeof x.additionalProperties === 'object') || (x.items && /^\d+$/.test(p))));
    if (!objectish) return null;
    s = objectish.properties?.[p] || (/^\d+$/.test(p) && objectish.items) || objectish.additionalProperties;
  }
  return deref(s);
}

export const loadSchema = () => JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'scripts', 'config', 'templates', 'config.schema.json'), 'utf8'));

// Keys older versions wrote that nothing reads any more: taken out before the schema check and named as warnings,
// so an old file stays valid and the person learns they can go.
export const OBSOLETE = [['setup'], ['evidence', 'audio', 'narration'], ['evidence', 'audio', 'tts'], ['evidence', 'audio', 'voice'], ['evidence', 'audio', 'lang'], ['evidence', 'audio', 'piperModel'], ['telemetry', 'via']];
export function withoutObsolete(raw) {
  const copy = structuredClone(raw || {});
  const found = [];
  for (const parts of OBSOLETE) {
    let o = copy;
    for (const p of parts.slice(0, -1)) o = o && typeof o === 'object' ? o[p] : undefined;
    if (o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, parts.at(-1))) { delete o[parts.at(-1)]; found.push(parts.join('.')); }
  }
  return { raw: copy, found };
}

// Leaf keys of an object as dotted paths; lists and empty objects are leaves.
export function leaves(obj, prefix = '') {
  const out = [];
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) out.push(...leaves(v, key));
    else out.push([key, v]);
  }
  return out;
}

// Writes one key into one layer's file, creating the file (and the user folder) when missing.
export function writeKey(file, key, value) {
  const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  setKey(data, key, value);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmpFile = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmpFile, file);
  return data;
}

const print = (v) => console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'origin', 'user', 'project', 'write']);
  const [cmd, arg, value] = _;
  if (cmd === 'set' || cmd === 'unset') {
    if (!arg || (cmd === 'set' && value === undefined) || flags.user === flags.project) { console.error(`Usage: config.mjs ${cmd} <key>${cmd === 'set' ? ' <value>' : ''} --user|--project`); process.exit(2); }
    let parts;
    try { parts = keyParts(arg); } catch (e) { console.error(e.message); process.exit(2); }
    const top = parts[0];
    // worktree.dir (where this machine keeps worktrees) and worktree.portShift (its ports) are the worktree keys the user
    // file holds (lib/config.mjs).
    if (flags.user && !userMaySet(parts.slice(0, 2).join('.'))) { console.error(`${PROJECT_ONLY.includes(top) ? top : arg} describes one project or a team rule and is read only from the project file; use --project.`); process.exit(1); }
    let file;
    if (flags.user) file = userConfigFile();
    else {
      let root;
      try { root = loadConfig(flags.root || process.cwd()).root; } catch (e) { console.error(`error: ${e.message}`); process.exit(1); }
      file = projectConfigFile(root);
      if (!fs.existsSync(file)) { console.error('zero-friction is not set up in this project; setup writes the project file first.'); process.exit(1); }
    }
    const schema = loadSchema();
    const next = cmd === 'set' ? parseValue(value, schemaAt(schema, parts)) : undefined;
    // A value that breaks the schema is refused before the file changes; errors the file already had do not block.
    let current = {};
    try { current = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}; } catch (e) { console.error(`Invalid JSON in ${file}: ${e.message}`); process.exit(1); }
    const before = new Set(validate(schema, withoutObsolete(current).raw));
    const added = validate(schema, withoutObsolete(setKey(structuredClone(current), parts, next)).raw).filter((e) => !before.has(e));
    if (added.length) { console.error(`Not written: ${added.join('; ')}`); process.exit(1); }
    writeKey(file, parts, next);
    console.log(`${cmd === 'set' ? 'set' : 'removed'} ${arg} in ${flags.user ? 'user' : 'project'} file ${file}`);
    process.exit(0);
  }
  let loaded;
  try { loaded = loadConfig(flags.root || process.cwd()); } catch (e) { console.error(`error: ${e.message}`); process.exit(1); }
  const { root, configured, config, layers } = loaded;
  if (!configured && cmd !== 'where') process.stderr.write('zero-friction is not set up in this project; values are the template defaults and your user file.\n');
  const origin = (key) => {
    if (!configured && /^commands(\.|$)/.test(key)) return { layer: 'none', file: 'not set up: no commands run' };
    return originOf(layers, key) || { layer: 'default', file: layers[0].file };
  };
  if (cmd === 'get') {
    const v = getKey(config, arg);
    if (v === undefined) { console.error(`No key ${arg}`); process.exit(1); }
    if (!flags.origin) print(v);
    else if (!arg) { console.error('get --origin needs a key; list --origin shows every key.'); process.exit(2); }
    else if (flags.json) print({ key: arg, value: v, ...origin(arg) });
    else { const o = origin(arg); print(v); console.log(`(from ${o.layer}: ${o.file}${o.alsoFrom?.length ? `; also ${o.alsoFrom.join(', ')}` : ''})`); }
  } else if (cmd === 'list') {
    const rows = leaves(config).map(([key, v]) => ({ key, value: v, ...(flags.origin ? origin(key) : {}) }));
    if (flags.json) print(rows);
    else for (const r of rows) console.log(`${r.key} = ${JSON.stringify(r.value)}${flags.origin ? `  [${r.layer}]` : ''}`);
  } else if (cmd === 'where') {
    const rows = layers.map((l) => ({ layer: l.name, file: l.file, exists: l.name === 'default' ? true : !!l.exists }));
    if (flags.json) print(rows);
    else for (const r of rows) console.log(`${r.layer.padEnd(8)} ${r.exists ? 'found  ' : 'missing'} ${r.file}`);
  } else if (cmd === 'for') {
    if (!arg) { console.error('Usage: config.mjs for <file>'); process.exit(2); }
    const rel = path.relative(root, path.resolve(process.cwd(), arg)).split(path.sep).join('/');
    const r = configFor(config, rel, matches, root);
    // A stack skill copied from an older pack may state old versions and miss newer executors or migrations: name
    // the plugin's copy, so the session reads the generic part there before editing.
    try {
      const { outdatedPacks } = await import('../setup/install-stack-skills.mjs');
      const old = outdatedPacks(root, { config }).filter((o) => r.stackSkills.includes(o.skill));
      if (old.length) r.outdatedSkills = old.map((o) => ({ skill: o.skill, pluginCopy: path.join(PLUGIN_ROOT, 'stacks', o.pack, 'SKILL.md'), note: 'older than the plugin pack: read the plugin copy for the generic part, and the installed packages for versions' }));
    } catch {}
    print(r);
  } else if (cmd === 'projects') print(config.projects);
  else if (cmd === 'validate') {
    const user = layers.find((l) => l.name === 'user');
    const results = [];
    if (user.exists) {
      const raw = JSON.parse(fs.readFileSync(user.file, 'utf8'));
      results.push({ layer: 'user', file: user.file, ...validateConfig(root, raw, { layer: 'user' }) });
    }
    if (configured) {
      const file = projectConfigFile(root);
      const userRaw = user.exists ? JSON.parse(fs.readFileSync(user.file, 'utf8')) : {};
      results.push({ layer: 'project', file, ...validateConfig(root, JSON.parse(fs.readFileSync(file, 'utf8')), { userRaw }) });
    }
    if (!results.length) { console.error('No .zero-friction/config.json or user config to validate.'); process.exit(1); }
    const errors = results.flatMap((r) => r.errors);
    if (flags.json) print(results.length === 1 && results[0].layer === 'project' ? { errors: results[0].errors, warnings: results[0].warnings } : { errors, warnings: results.flatMap((r) => r.warnings), files: results });
    else {
      for (const r of results) {
        for (const e of r.errors) console.log(`error (${r.layer}): ${e}`);
        for (const w of r.warnings) console.log(`warning (${r.layer}): ${w}`);
      }
      if (!errors.length && !results.some((r) => r.warnings.length)) console.log('config is valid');
    }
    process.exit(errors.length ? 1 : 0);
  } else if (cmd === 'tidy') {
    if (!configured) { console.error('zero-friction is not set up in this project: no project file to tidy.'); process.exit(1); }
    const file = projectConfigFile(root);
    let raw;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error(`Invalid JSON in ${file}: ${e.message}`); process.exit(1); }
    const user = layers.find((l) => l.name === 'user');
    let userRaw = {};
    try { if (user?.exists) userRaw = JSON.parse(fs.readFileSync(user.file, 'utf8')); } catch {}
    const keys = tidyKeys(raw, defaultConfig(), userRaw);
    const write = !!flags.write && keys.length;
    if (write) {
      const tmpFile = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmpFile, JSON.stringify(tidied(raw, keys), null, 2) + '\n');
      fs.renameSync(tmpFile, file);
    }
    if (flags.json) print({ file, keys: keys.map(({ key, value }) => ({ key, value })), removed: !!write });
    else if (!keys.length) console.log('No key of the project file equals the template\'s value.');
    else {
      for (const k of keys) console.log(`${k.key} = ${JSON.stringify(k.value)}`);
      console.log(write ? `removed ${keys.length} key(s) from ${file}` : `${keys.length} key(s) equal the template's value; config.mjs tidy --write removes them`);
    }
    process.exit(0);
  } else { console.error('Usage: config.mjs get [<key>] [--origin] | list [--origin] | where | set <key> <value> --user|--project | unset <key> --user|--project | for <file> | projects | validate [--json] | tidy [--write] [--json]'); process.exit(2); }
}
