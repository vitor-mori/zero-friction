#!/usr/bin/env node
// SessionStart in Claude Code on the web (CLAUDE_CODE_REMOTE=true): installs and wires the add-ons listed in
// addons.cloud.install for this session, because the cloud machine starts without them and nothing global survives it.
// Puts ~/.local/bin on PATH through CLAUDE_ENV_FILE. Does nothing on a local machine or when the list is empty.
// An environment setup script (addons.mjs cloud-script) is faster: it is cached with the environment.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, out } from '../scripts/lib/hookio.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';
import { check, plan, apply, addonsConfig } from '../scripts/setup/addons.mjs';

export function cloudAddons(cwd, env = process.env, home = os.homedir()) {
  if (env.CLAUDE_CODE_REMOTE !== 'true') return null;
  const { root, configured, config } = loadConfig(cwd);
  if (!configured) return null;
  const tools = addonsConfig(config).cloud.install;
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
