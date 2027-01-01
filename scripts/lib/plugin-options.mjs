// The plugin's userConfig options (set with /plugin configure) and how they reach the scripts.
// Claude Code hands them only to hook processes (CLAUDE_PLUGIN_OPTION_<KEY>). The SessionStart hook keeps the ones
// that are set in a file readable by this user only (options.json in the plugin's data folder, mode 0600) and puts its
// path in CLAUDE_ENV_FILE as ZF_OPTIONS_FILE; the REST scripts read the values from there (withCredentials). The
// values themselves go into CLAUDE_ENV_FILE, under ZF_ names, only for a connection the project's config says goes
// through the REST API (gitHost.connection or tracker.connection naming rest, api, http or token), which the agent's
// own commands use: otherwise every Bash call, test runner and dev server would carry the tokens.
// Values are never printed: only whether each one is set.
import fs from 'node:fs';
import path from 'node:path';

export const OPTIONS = [
  { key: 'git_host_token', env: 'ZF_GIT_HOST_TOKEN', label: 'git host token' },
  { key: 'tracker_token', env: 'ZF_TRACKER_TOKEN', label: 'tracker token' },
  { key: 'api_user', env: 'ZF_API_USER', label: 'API user (account email)' },
];
export const SECRET_ENV = OPTIONS.map((o) => o.env);
const OPTIONS_FILE = 'options.json';

const hookName = (key) => `CLAUDE_PLUGIN_OPTION_${key.toUpperCase()}`;

// A value PowerShell can also read from the env file: single quotes, no quote inside.
const quotable = (v) => !/['\r\n]/.test(v);

// The same reading of a connection as setup's token guide (scripts/setup/token-guide.mjs).
export const usesRest = (connection) => /\b(rest|api|http|token)\b/i.test(connection || '');

// The option keys whose values the agent's own commands need in the environment: those of a connection through the
// REST API. GitHub as both host and tracker shares the git host token; Bitbucket and Jira also need the account email.
export function restOptions(config = {}) {
  const out = new Set();
  const host = config.gitHost || {}; const tracker = config.tracker || {};
  const hostRest = host.kind && host.kind !== 'none' && usesRest(host.connection);
  const trackerRest = tracker.kind && tracker.kind !== 'none' && usesRest(tracker.connection);
  if (hostRest) out.add('git_host_token');
  if (trackerRest) out.add(host.kind === 'github' && tracker.kind === 'github' ? 'git_host_token' : 'tracker_token');
  if ((hostRest && host.kind === 'bitbucket') || (trackerRest && tracker.kind === 'jira')) out.add('api_user');
  return out;
}

// The options file: ZF_OPTIONS_FILE (set through the env file), else options.json in the plugin's data folder.
export function optionsFile(env = process.env) {
  if (env.ZF_OPTIONS_FILE) return env.ZF_OPTIONS_FILE;
  return env.CLAUDE_PLUGIN_DATA ? path.join(env.CLAUDE_PLUGIN_DATA, OPTIONS_FILE) : '';
}

// Writes the values to the options file, readable by its owner only, through a temporary file. Returns the path, or
// '' when there is no data folder.
function storeValues(values, dir) {
  if (!dir) return '';
  const file = path.join(dir, OPTIONS_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(values), { mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch {}
    fs.renameSync(tmp, file);
    return file;
  } catch { try { fs.rmSync(tmp, { force: true }); } catch {} return ''; }
}

// Keeps the options that are set in the options file and writes to the env file its path and, for a REST connection
// of the project (`config`, null for a project not set up), the values. Returns { exported, stored, skipped } with
// option keys only: exported reached the environment, stored is in the file.
export function exportOptions(env = process.env, envFile = env.CLAUDE_ENV_FILE, { config = null, dataDir = env.CLAUDE_PLUGIN_DATA } = {}) {
  const exported = [];
  const skipped = [];
  const values = {};
  const lines = [];
  const wanted = config ? restOptions(config) : new Set();
  for (const o of OPTIONS) {
    const v = (env[hookName(o.key)] || '').trim();
    if (!v) continue;
    values[o.env] = v;
    if (!wanted.has(o.key)) continue;
    if (!quotable(v)) { skipped.push(o.key); continue; }
    lines.push(`export ${o.env}='${v}'`);
    exported.push(o.key);
  }
  const stored = Object.keys(values).length ? storeValues(values, dataDir) : '';
  if (stored && quotable(stored)) lines.push(`export ZF_OPTIONS_FILE='${stored}'`);
  // A line already in the file (a resume, or the second SessionStart hook of the session) is not written again.
  let have = '';
  try { have = envFile ? fs.readFileSync(envFile, 'utf8') : ''; } catch {}
  const fresh = lines.filter((l) => !have.split(/\r?\n/).includes(l));
  if (envFile && fresh.length) fs.appendFileSync(envFile, `${fresh.join('\n')}\n`);
  return { exported: envFile ? exported : [], stored: stored ? OPTIONS.filter((o) => values[o.env]).map((o) => o.key) : [], skipped };
}

// The values from the options file, or {}.
export function storedValues(env = process.env) {
  const file = optionsFile(env);
  if (!file) return {};
  try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

// `env` with the options filled in from the options file where it has none of its own (ZF_ names). For the scripts
// that call the REST APIs.
export function withCredentials(env = process.env) {
  if (SECRET_ENV.every((k) => env[k])) return env;
  const stored = storedValues(env);
  const out = { ...env };
  for (const k of SECRET_ENV) if (!out[k] && typeof stored[k] === 'string' && stored[k]) out[k] = stored[k];
  return out;
}

// `env` without the options, for the commands the plugin starts (checks, formatters, dev servers): they never need
// the tokens.
export function withoutCredentials(env = process.env) {
  if (!SECRET_ENV.some((k) => k in env)) return env;
  const out = { ...env };
  for (const k of SECRET_ENV) delete out[k];
  return out;
}

// Which options are set, as seen by a script run through the Bash tool (ZF_ names or the options file) or by a hook.
export function optionsSet(env = process.env) {
  const full = withCredentials(env);
  return Object.fromEntries(OPTIONS.map((o) => [o.key, Boolean((full[o.env] || env[hookName(o.key)] || '').trim())]));
}
