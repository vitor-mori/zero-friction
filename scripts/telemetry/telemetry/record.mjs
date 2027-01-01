// Records one failure of the plugin, cleaned, when the person turned reports on; does nothing otherwise. Never
// throws and never writes to stdout or stderr: a report must not change what the hook or script was doing.
//
//   kind       crash (a script or hook threw), usage (a script refused how it was called), gave-up (a gate let the
//              turn end after its last attempt), exit (a script ended with another error; kept here only), and the
//              friction in the flow that flow.mjs counts: repeat, loop, manual, cut-short
//   source     the plugin file, relative to the plugin (scripts/delivery/push.mjs, hooks/exit-gate.mjs)
//   signature  what went wrong; cleaned again here whatever the caller passed
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { consent } from './consent.mjs';
import { appendEvent } from './store.mjs';
import { pluginVocabulary } from './vocab.mjs';
import { scrub, projectWords, crashSignature } from './sanitize.mjs';

export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const KINDS = ['crash', 'usage', 'gave-up', 'exit', 'repeat', 'loop', 'manual', 'cut-short'];

const hash = (s, n = 12) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, n);

export function pluginVersion(root = PLUGIN_ROOT) {
  try { return JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8')).version || '0'; } catch { return '0'; }
}

function git(cwd, args) {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).trim(); } catch { return ''; }
}

const LIMIT = 200;
const lines = (text) => String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, LIMIT);
const repoOf = (url) => String(url).replace(/^.*[:/]([^/]+\/[^/]+?)(\.git)?\/?$/, '$1');

// The names of the workspace's packages (package.json workspaces, pnpm-workspace.yaml), reading one level of a
// folder/* pattern and at most LIMIT packages.
function workspaceNames(root) {
  const names = [];
  const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
  let pkg = {};
  try { pkg = JSON.parse(read(path.join(root, 'package.json')) || '{}'); } catch {}
  const patterns = [...(Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages || [])];
  for (const m of read(path.join(root, 'pnpm-workspace.yaml')).matchAll(/^\s*-\s*['"]?([^'"#\n]+?)['"]?\s*$/gm)) patterns.push(m[1]);
  for (const pattern of patterns.slice(0, 20)) {
    const base = String(pattern).replace(/\/?\*+.*$/, '');
    if (!base || base.startsWith('!') || base.includes('..')) continue;
    const dirs = /\*/.test(pattern) ? (() => { try { return fs.readdirSync(path.join(root, base)).map((d) => path.join(base, d)); } catch { return []; } })() : [base];
    for (const d of dirs.slice(0, LIMIT)) {
      try { names.push(JSON.parse(read(path.join(root, d, 'package.json')) || '{}').name, path.basename(d)); } catch {}
      if (names.length >= LIMIT) return names;
    }
  }
  return names;
}

// What names this project and this machine, to be hidden from every recorded text: the folder and the folders next
// to it, every git remote, every local branch, the user and the host, the package and the workspace's packages.
export function wordsOf(cwd, root, env = process.env) {
  const top = root || cwd;
  const parts = [path.basename(top), path.basename(cwd), os.hostname(), env.USER, env.USERNAME];
  try { parts.push(os.userInfo().username); } catch {}
  for (const l of lines(git(cwd, ['remote', '-v']))) { const [name, url] = l.split(/\s+/); parts.push(name, repoOf(url || '')); }
  parts.push(...lines(git(cwd, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])));
  parts.push(git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']), git(cwd, ['config', 'user.name']), git(cwd, ['config', 'user.email']));
  try { parts.push(JSON.parse(fs.readFileSync(path.join(top, 'package.json'), 'utf8')).name); } catch {}
  parts.push(...workspaceNames(top));
  try { parts.push(...fs.readdirSync(path.dirname(path.resolve(top)), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).slice(0, LIMIT)); } catch {}
  return projectWords(parts.filter((p) => typeof p === 'string'));
}

export function platformOf(env = process.env) {
  if (process.platform === 'linux' && (env.WSL_DISTRO_NAME || /microsoft/i.test(os.release()))) return 'wsl';
  return process.platform;
}

export function fingerprint({ kind, source, signature }) { return hash(`${kind}|${source}|${signature}`); }

// The vocabulary is built in memory from the plugin's own files (vocab.mjs); `env` is kept for the callers.
export const vocabularyOf = () => pluginVocabulary(PLUGIN_ROOT);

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
