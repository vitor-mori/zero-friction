// The three layers of the config (the plugin's template, the person's user file, the project's file), which keys
// each may set, and where a value came from.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PLUGIN_ROOT } from './root.mjs';

export function isObject(v) { return v && typeof v === 'object' && !Array.isArray(v); }

export function deepMerge(base, over) {
  if (!isObject(base) || !isObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObject(v) && isObject(base[k]) ? deepMerge(base[k], v) : v;
  return out;
}

export const DEFAULT_CONFIG_FILE = path.join(PLUGIN_ROOT, 'scripts', 'config', 'templates', 'config.json');

export function defaultConfig() {
  return JSON.parse(fs.readFileSync(DEFAULT_CONFIG_FILE, 'utf8'));
}

// Three layers, lowest first: the plugin's template, the person's user file, the project's file. A later layer wins;
// objects merge key by key, lists and strings replace. Keys that describe the project itself, or the team's rules
// that the hooks and checks enforce (files: unit checks; commits: the message check; reuse: the copy scan), are read
// only from the project file, so one person's file never changes what the team's hooks run or hold.
export const PROJECT_ONLY = ['$schema', 'version', 'projectType', 'projects', 'commands', 'gates', 'fullCheckBeforePush', 'stackSkills', 'tagRules', 'generators', 'paths', 'gitHost', 'tracker', 'designSystem', 'docsKeptAsReference', 'deliveriesOnMerge', 'worktree', 'ui', 'mirror', 'files', 'commits', 'reuse', 'deliveriesInGit', 'protectMainCheckout'];
// Inside a project-only object, the keys a person's own file may still set, with the type each must have: worktree.dir
// is where this machine keeps worktrees (a folder outside the repository, such as ~/worktrees/{repo}), and
// worktree.portShift moves this machine's ports (each WSL distro its own, since the distros share one network).
// tracker.url in the person's file names a tracker they trust with their token (a self-hosted Jira): the project file
// alone, which anyone with push access writes, never sends the token to a host outside Atlassian Cloud
// (trustedCredentialHost below).
export const USER_ALLOWED = { worktree: ['dir', 'portShift'], tracker: ['url'] };
const USER_TYPES = { 'worktree.dir': (v) => typeof v === 'string', 'worktree.portShift': (v) => Number.isInteger(v), 'tracker.url': (v) => typeof v === 'string' };
// Inside an object the user file may set, the keys that are still the team's rule: which changed files count as a
// visual change decides when the exit gate asks for evidence.
export const PROJECT_ONLY_SUBKEYS = { evidence: ['visualChangeGlobs'] };
export const LAYERS = ['default', 'user', 'project'];

// True when a dotted key may be written to the user file (config.mjs set --user).
export function userMaySet(key) {
  const [top, sub] = String(key).split('.');
  if (PROJECT_ONLY.includes(top)) return !!sub && (USER_ALLOWED[top] || []).includes(sub);
  return !(sub && (PROJECT_ONLY_SUBKEYS[top] || []).includes(sub));
}

// The keys of a raw user file that are ignored there, as dotted names ('worktree.portBase', 'commits').
export function userIgnoredKeys(raw) {
  const out = [];
  for (const [k, v] of Object.entries(raw || {})) {
    if (PROJECT_ONLY.includes(k)) {
      const allowed = USER_ALLOWED[k] || [];
      if (allowed.length && isObject(v)) out.push(...Object.keys(v).filter((s) => !allowed.includes(s)).map((s) => `${k}.${s}`));
      else out.push(k);
    } else if (PROJECT_ONLY_SUBKEYS[k] && isObject(v)) out.push(...Object.keys(v).filter((s) => PROJECT_ONLY_SUBKEYS[k].includes(s)).map((s) => `${k}.${s}`));
  }
  return out;
}

// The user file: ZF_CONFIG_HOME, else %APPDATA%\zero-friction on Windows, else $XDG_CONFIG_HOME/zero-friction or
// ~/.config/zero-friction. Not ${CLAUDE_PLUGIN_DATA}: Claude Code deletes that folder when the plugin is uninstalled.
export function userConfigDir(env = process.env, platform = process.platform) {
  if (env.ZF_CONFIG_HOME) return path.resolve(env.ZF_CONFIG_HOME);
  if (platform === 'win32' && env.APPDATA) return path.join(env.APPDATA, 'zero-friction');
  const xdg = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(os.homedir(), '.config');
  return path.join(xdg, 'zero-friction');
}
export const userConfigFile = (env, platform) => path.join(userConfigDir(env, platform), 'config.json');
export const projectConfigFile = (root) => path.join(root, '.zero-friction', 'config.json');

export function readJson(file, label) {
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { throw new Error(`Invalid JSON in ${label} ${file}: ${e.message}`); }
}

// The user file without the project-only keys, plus the names it had to drop (validate reports them).
export function userLayer(file = userConfigFile()) {
  const raw = readJson(file, 'user config') || {};
  const values = {};
  const dropped = [];
  for (const [k, v] of Object.entries(raw)) {
    if (PROJECT_ONLY.includes(k)) {
      const allowed = (USER_ALLOWED[k] || []).filter((s) => isObject(v) && (USER_TYPES[`${k}.${s}`] || (() => true))(v[s]));
      if (!allowed.length) { dropped.push(k); continue; }
      values[k] = Object.fromEntries(allowed.map((s) => [s, v[s]]));
      if (Object.keys(v).length > allowed.length) dropped.push(`${k} (all but ${allowed.join(', ')})`);
    } else if (PROJECT_ONLY_SUBKEYS[k] && isObject(v)) {
      const team = Object.keys(v).filter((s) => PROJECT_ONLY_SUBKEYS[k].includes(s));
      values[k] = Object.fromEntries(Object.entries(v).filter(([s]) => !team.includes(s)));
      dropped.push(...team.map((s) => `${k}.${s}`));
    } else values[k] = v;
  }
  return { file, exists: fs.existsSync(file), raw, values, dropped };
}

export function hasKey(obj, key) {
  let v = obj;
  for (const part of key.split('.')) {
    if (v === null || typeof v !== 'object' || !Object.prototype.hasOwnProperty.call(v, part)) return false;
    v = v[part];
  }
  return true;
}

// The value a layer's own file sets for a dotted key, or undefined (loadConfig's `layers`).
export function layerValue(layers, name, key) {
  let v = (layers || []).find((l) => l.name === name)?.values;
  for (const part of String(key).split('.')) { if (v === null || typeof v !== 'object') return undefined; v = v[part]; }
  return v;
}

// Whether a token may go to `url`: https only, and a host of Atlassian Cloud (`cloudSuffix`) or the host of the same
// key in the person's own file (`userKey`, such as tracker.url). The project file alone never decides where a token goes.
export function trustedCredentialHost(url, layers, { cloudSuffix = '.atlassian.net', userKey = 'tracker.url' } = {}) {
  let u;
  try { u = new URL(String(url || '')); } catch { return { ok: false, why: 'not a valid address' }; }
  if (u.protocol !== 'https:') return { ok: false, why: `${u.protocol.replace(/:$/, '')} is not https` };
  const host = u.hostname.toLowerCase();
  if (cloudSuffix && host.endsWith(cloudSuffix)) return { ok: true };
  let own = '';
  try { own = new URL(String(layerValue(layers, 'user', userKey) || '')).hostname.toLowerCase(); } catch {}
  return own && own === host ? { ok: true } : { ok: false, why: `${host} is not on ${cloudSuffix.replace(/^\./, '')} and your user config does not name it (${userKey})` };
}

// The layer that gave a key its value: the highest layer whose file sets it. For an object, `alsoFrom` names the
// lower layers that fill the keys the top one leaves out.
export function originOf(layers, key) {
  const setting = layers.filter((l) => hasKey(l.values, key)).reverse();
  if (!setting.length) return null;
  return { layer: setting[0].name, file: setting[0].file, alsoFrom: setting.slice(1).map((l) => l.name) };
}
