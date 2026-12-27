// The plugin's userConfig options (set with /plugin configure) and how they reach the session.
// Claude Code hands them only to hook processes (CLAUDE_PLUGIN_OPTION_<KEY>); the SessionStart hook
// copies the ones that are set into CLAUDE_ENV_FILE under ZF_ names, so scripts run through the Bash
// tool can read them. Values are never printed: only whether each one is set.
import fs from 'node:fs';

export const OPTIONS = [
  { key: 'git_host_token', env: 'ZF_GIT_HOST_TOKEN', label: 'git host token' },
  { key: 'tracker_token', env: 'ZF_TRACKER_TOKEN', label: 'tracker token' },
  { key: 'api_user', env: 'ZF_API_USER', label: 'API user (account email)' },
];

const hookName = (key) => `CLAUDE_PLUGIN_OPTION_${key.toUpperCase()}`;

// A value PowerShell can also read from the env file: single quotes, no quote inside.
const quotable = (v) => !/['\r\n]/.test(v);

// Writes the options that are set to the env file. Returns { exported, skipped } with option keys only.
export function exportOptions(env = process.env, envFile = env.CLAUDE_ENV_FILE) {
  const exported = [];
  const skipped = [];
  const lines = [];
  for (const o of OPTIONS) {
    const v = (env[hookName(o.key)] || '').trim();
    if (!v) continue;
    if (!quotable(v)) { skipped.push(o.key); continue; }
    lines.push(`export ${o.env}='${v}'`);
    exported.push(o.key);
  }
  // A line already in the file (a resume, or the second SessionStart hook of the session) is not written again.
  let have = '';
  try { have = envFile ? fs.readFileSync(envFile, 'utf8') : ''; } catch {}
  const fresh = lines.filter((l) => !have.split(/\r?\n/).includes(l));
  if (envFile && fresh.length) fs.appendFileSync(envFile, `${fresh.join('\n')}\n`);
  return { exported: envFile ? exported : [], skipped };
}

// Which options are set, as seen by a script run through the Bash tool (ZF_ names) or by a hook.
export function optionsSet(env = process.env) {
  return Object.fromEntries(OPTIONS.map((o) => [o.key, Boolean((env[o.env] || env[hookName(o.key)] || '').trim())]));
}
