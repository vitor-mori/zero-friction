#!/usr/bin/env node
// The project's commit convention and where its changelog comes from: what the repository already uses
// (commitizen, commitlint, Nx Release, changesets, release-please, semantic-release, git-cliff, a buffer
// changelog...), how far recent history follows Conventional Commits, and the settings in `commits` and
// `changelog` of the config (three layers; "auto" means "go by what the repository uses").
// Also checks a message against the convention and builds one, so commits and PR titles (the squash commit)
// follow it without a tool installed. Read-only: nothing here installs, commits or writes. The code lives in
// commit-convention/: detect, settings, resolve, check, build, suggest.
// Usage:
//   commit-convention.mjs detect [--json]
//   commit-convention.mjs check "<message>" | --file <path> [--json]
//   commit-convention.mjs message --type <t> --subject "<text>" [--scope <s>] [--body "<text>"] [--breaking "<what breaks>"] [--issue <KEY>] [--changes "feat:text;fix:text"]
//   commit-convention.mjs scopes
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, findProjectRoot } from '../lib/config.mjs';
import { resolve, scopesFor } from './commit-convention/resolve.mjs';
import { checkMessage } from './commit-convention/check.mjs';
import { buildMessage } from './commit-convention/build.mjs';
import { recommend } from './commit-convention/suggest.mjs';

export { PRESET_TYPES, HEADER, settingsOf } from './commit-convention/settings.mjs';
export { detectTools, detectBuffer, conformity, nxTypes } from './commit-convention/detect.mjs';
export { changeLineRegex } from './commit-convention/check.mjs';
export { resolve, scopesFor, checkMessage, buildMessage, recommend };

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const cmd = _[0];
  // A config that does not parse must not refuse every commit through the commit-msg hook: the check falls back to
  // what the repository shows (config {}), and when even that fails it says so in one line and lets the commit through.
  let root; let config; let r; let scopes;
  try { ({ root, config } = loadConfig()); } catch (e) {
    console.error(`zero-friction: ${String(e.message || e).split('\n')[0]}; going by what the repository shows.`);
    config = {};
  }
  try {
    root ||= findProjectRoot();
    r = resolve(root, config);
    scopes = scopesFor(config, r);
  } catch (e) {
    console.error(`zero-friction: commit convention not read (${String(e.message || e).split('\n')[0]}); nothing checked.`);
    process.exit(cmd === 'check' ? 0 : 2);
  }
  const str = (v) => (typeof v === 'string' ? v : '');
  if (cmd === 'detect') {
    const rec = recommend(root, config, r);
    if (flags.json) { console.log(JSON.stringify({ ...r, scopes, recommend: rec }, null, 2)); process.exit(0); }
    console.log(`convention: ${r.convention} (${r.why})`);
    console.log(`changelog: ${r.source}${r.tool ? ` via ${r.tool}` : ''} (${r.sourceWhy})`);
    for (const t of r.tools) console.log(`tool: ${t.name} in ${t.file} (${t.roles.join(', ')})${t.adapter ? `, adapter ${t.adapter}` : ''}${t.deprecated ? ', deprecated' : ''}`);
    for (const h of r.hooks) console.log(`hook: ${h.hook} in ${h.file}${h.runs ? ` runs ${h.runs}` : ''}`);
    for (const p of r.prTitle) console.log(`PR title checked in ${p}`);
    console.log(`history: ${r.conformity.matching}/${r.conformity.checked} recent commits follow Conventional Commits`);
    if (scopes.length) console.log(`scopes: ${scopes.join(', ')}`);
    for (const x of rec) console.log(`suggest: ${x.what}. Why: ${x.why}. Cost: ${x.cost}.`);
  } else if (cmd === 'check') {
    const msg = flags.file ? fs.readFileSync(path.resolve(str(flags.file)), 'utf8') : _.slice(1).join(' ');
    const errors = checkMessage(msg, { convention: r.convention, settings: r.settings, scopes });
    if (flags.json) console.log(JSON.stringify({ convention: r.convention, ok: !errors.length, errors }, null, 2));
    else console.log(errors.length ? errors.map((e) => `- ${e}`).join('\n') : `ok (${r.convention === 'conventional' ? 'Conventional Commits' : 'no convention: length and layout only'})`);
    process.exit(errors.length ? 1 : 0);
  } else if (cmd === 'message') {
    if (!str(flags.subject) || (r.convention === 'conventional' && !str(flags.type))) { console.error('Usage: commit-convention.mjs message --type <t> --subject "..." [--scope s] [--body "..."] [--breaking "..."] [--issue KEY]'); process.exit(2); }
    // A ";" separates changes only before "<type>:", so a ";" inside one change's text stays in it.
    const changes = str(flags.changes).split(/;\s*(?=[a-z][a-z0-9-]*:)/).map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf(':'); return { type: x.slice(0, i).trim(), text: x.slice(i + 1).trim() }; });
    const text = buildMessage({ type: str(flags.type), scope: str(flags.scope), subject: str(flags.subject), body: str(flags.body), breaking: str(flags.breaking), issue: str(flags.issue), changes }, { convention: r.convention, settings: r.settings });
    const errors = checkMessage(text, { convention: r.convention, settings: r.settings, scopes });
    process.stdout.write(text);
    if (errors.length) { console.error(errors.map((e) => `- ${e}`).join('\n')); process.exit(1); }
  } else if (cmd === 'scopes') {
    console.log(scopes.length ? scopes.join('\n') : `(${r.settings.scopes === 'none' ? 'no scopes' : 'any scope'})`);
  } else {
    console.error('Usage: commit-convention.mjs detect [--json] | check "<message>" | --file f | message --type t --subject s [...] | scopes');
    process.exit(2);
  }
}
