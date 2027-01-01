#!/usr/bin/env node
// SessionStart in Claude Code on the web (CLAUDE_CODE_REMOTE=true): installs and wires the add-ons of
// addons.cloud.install for this session, because the cloud machine starts without them and nothing global survives it.
// Installing runs programs from the network (some through a vendor's `curl | sh` script), so a list in the committed
// project file alone never runs: it is the team's suggestion, and each person opts in for their own cloud environment,
// either with the variable ZF_CLOUD_ADDONS in that environment's settings (1 or true: the project's list; a comma list:
// those add-ons) or with addons.cloud.install in their user file. Without an opt-in the hook only says how to give one.
// Puts ~/.local/bin on PATH through CLAUDE_ENV_FILE. Does nothing on a local machine or when no list is set.
// An environment setup script (addons.mjs cloud-script) is faster: it is cached with the environment.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, out } from '../scripts/lib/hookio.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';
import { check, plan, apply, addonsConfig } from '../scripts/setup/addons.mjs';

export const CLOUD_ADDONS = ['rtk', 'codegraph', 'ffmpeg', 'plugins'];

// The add-ons this person opted in to: { tools, from } with from 'env', 'user' or null (no opt-in), and `suggested`,
// the project's list.
export function cloudOptIn(config, layers, env = process.env) {
  const suggested = addonsConfig(config).cloud.install;
  const raw = String(env.ZF_CLOUD_ADDONS || '').trim();
  if (raw) {
    if (/^(0|false|no|off)$/i.test(raw)) return { tools: [], from: 'env', suggested };
    if (/^(1|true|yes|on)$/i.test(raw)) return { tools: suggested, from: 'env', suggested };
    return { tools: raw.split(',').map((x) => x.trim()).filter((x) => CLOUD_ADDONS.includes(x)), from: 'env', suggested };
  }
  const user = (layers || []).find((l) => l.name === 'user')?.values?.addons?.cloud?.install;
  if (Array.isArray(user)) return { tools: user.filter((x) => CLOUD_ADDONS.includes(x)), from: 'user', suggested };
  return { tools: [], from: null, suggested };
}

export function cloudAddons(cwd, env = process.env, home = os.homedir()) {
  if (env.CLAUDE_CODE_REMOTE !== 'true') return null;
  const { root, configured, config, layers } = loadConfig(cwd);
  if (!configured) return null;
  const { tools, from, suggested } = cloudOptIn(config, layers, env);
  if (!from) return suggested.length ? `- Cloud add-ons suggested by this project (${suggested.join(', ')}) were not installed: installing runs programs from the network, so each person opts in for their own cloud environment. To have them at every session start, add the variable ZF_CLOUD_ADDONS=1 to this environment's settings, or paste the script \`addons.mjs cloud-script\` prints into its setup script.` : null;
  if (!tools.length) return null;
  // In the cloud the add-ons listed are wanted whatever the local defaults say.
  const cfg = { ...config, addons: { ...config.addons, ...Object.fromEntries(tools.map((t) => [t, { ...(config.addons?.[t] || {}), enabled: true }])) } };
  const steps = plan(check(root, cfg, env, home), cfg, { only: tools, platform: 'linux', env });
  const done = steps.length ? apply(root, steps, { env, home }) : [];
  // Once per env file: a resume runs this hook again, and each line ran before every Bash command.
  if (env.CLAUDE_ENV_FILE) {
    const line = `export PATH="${path.join(home, '.local', 'bin')}:$PATH"`;
    let have = '';
    try { have = fs.readFileSync(env.CLAUDE_ENV_FILE, 'utf8'); } catch {}
    if (!have.split(/\r?\n/).includes(line)) fs.appendFileSync(env.CLAUDE_ENV_FILE, `${line}\n`);
  }
  const failed = done.filter((s) => !s.ok);
  return failed.length ? `- Cloud add-ons: ${failed.map((s) => `${s.addon} ${s.kind} failed`).join(', ')}. The environment's network may block the download; checking-health says how to fix it.` : done.length ? `- Cloud add-ons ready for this session: ${[...new Set(done.map((s) => s.addon))].join(', ')}.` : null;
}

if (isMain(import.meta.url)) {
  const input = readInput();
  let note = null;
  try { note = cloudAddons(input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd()); } catch (e) { note = `- Cloud add-ons could not be set up: ${e.message}`; }
  if (note) out({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: note } });
}
