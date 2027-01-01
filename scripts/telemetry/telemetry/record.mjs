// Records one failure of the plugin, cleaned, when the person turned reports on; does nothing otherwise. Never
// throws and never writes to stdout or stderr: a report must not change what the hook or script was doing.
//
//   kind       crash (a script or hook threw), usage (a script refused how it was called), gave-up (a gate let the
//              turn end after its last attempt), exit (a script ended with another error; kept here only)
//   source     the plugin file, relative to the plugin (scripts/delivery/push.mjs, hooks/exit-gate.mjs)
//   signature  what went wrong; cleaned again here whatever the caller passed
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { consent } from './consent.mjs';
import { appendEvent, telemetryDir } from './store.mjs';
import { pluginVocabulary } from './vocab.mjs';
import { scrub, projectWords, crashSignature } from './sanitize.mjs';

export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const KINDS = ['crash', 'usage', 'gave-up', 'exit'];

const hash = (s, n = 12) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, n);

export function pluginVersion(root = PLUGIN_ROOT) {
  try { return JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8')).version || '0'; } catch { return '0'; }
}

function git(cwd, args) {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).trim(); } catch { return ''; }
}

// What names this project and this machine, to be hidden from every recorded text.
export function wordsOf(cwd, root, env = process.env) {
  const parts = [path.basename(root || cwd), path.basename(cwd), os.hostname(), env.USER, env.USERNAME];
  try { parts.push(os.userInfo().username); } catch {}
  parts.push(git(cwd, ['config', '--get', 'remote.origin.url']).replace(/^.*[:/]([^/]+\/[^/]+?)(\.git)?$/, '$1'));
  parts.push(git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']), git(cwd, ['config', 'user.name']), git(cwd, ['config', 'user.email']));
  try { parts.push(JSON.parse(fs.readFileSync(path.join(root || cwd, 'package.json'), 'utf8')).name); } catch {}
  return projectWords(parts);
}

export function platformOf(env = process.env) {
  if (process.platform === 'linux' && (env.WSL_DISTRO_NAME || /microsoft/i.test(os.release()))) return 'wsl';
  return process.platform;
}

export function fingerprint({ kind, source, signature }) { return hash(`${kind}|${source}|${signature}`); }

export const vocabularyOf = (env = process.env) => pluginVocabulary(PLUGIN_ROOT, { dir: telemetryDir(env), version: pluginVersion() });

export function record({ kind, source, signature, frames = [] }, { cwd = process.cwd(), env = process.env, session = '', client = 'claude', now = new Date(), words } = {}) {
  if (typeof session === 'function') { try { session = session(); } catch { session = ''; } }
  session = session || env.CLAUDE_CODE_SESSION_ID || env.CLAUDE_SESSION_ID || '';
  try {
    if (!KINDS.includes(kind) || !source) return null;
    const c = consent({ cwd, env });
    if (!c.enabled) return null;
    const src = String(source).replace(/\\/g, '/');
    const vocab = vocabularyOf(env);
    if (!vocab.files.has(src)) return null;
    const sig = scrub(signature, { words: words || wordsOf(cwd, c.root, env), vocab });
    const event = {
      t: now.toISOString().slice(0, 10),
      kind, source: src, sig,
      frames: frames.filter((f) => /^[\w./-]+:\d+$/.test(f) && vocab.files.has(f.replace(/:\d+$/, ''))).slice(0, 3),
      fp: fingerprint({ kind, source: src, signature: sig }),
      v: pluginVersion(), client: ['claude', 'codex', 'gemini'].includes(client) ? client : 'other',
      os: platformOf(env), node: process.versions.node.split('.')[0],
      // Local only, to count sessions and projects: report.mjs sends the counts, never these.
      s: session ? hash(session, 8) : '', p: hash(c.root || cwd, 8),
    };
    appendEvent(event, env);
    return event;
  } catch { return null; }
}

// For a hook or script: a throw nobody caught is recorded before Node prints it and exits as usual. The monitor
// event changes nothing in how the process ends. A later call (readInput after isMain) adds what it knows: the
// folder, the session and the agent from the hook input.
let watched = null;
export function watchCrashes(file, opts = {}) {
  if (watched) { Object.assign(watched, Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined))); return; }
  watched = { ...opts };
  const source = path.relative(PLUGIN_ROOT, path.resolve(file)).replace(/\\/g, '/');
  process.on('uncaughtExceptionMonitor', (err) => {
    try {
      const cwd = watched.cwd || process.cwd();
      const env = watched.env || process.env;
      const c = consent({ cwd, env });
      if (!c.enabled) return;
      const words = wordsOf(cwd, c.root, env);
      const { signature, frames } = crashSignature(err, PLUGIN_ROOT, { words, vocab: vocabularyOf(env) });
      record({ kind: 'crash', source, signature, frames }, { ...watched, cwd, env, words });
    } catch {}
  });
}
