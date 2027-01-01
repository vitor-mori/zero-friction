// What a failure looks like once nothing of the project or the person is left in it. Used when an event is recorded
// (only the cleaned text is ever written) and again by the relay before it opens an issue.
//
// The approach is to remove, not to pick out: every path, link, address, quoted value, key, hash, long number and
// word that names the project or the machine becomes a placeholder, then anything that is not plain ASCII goes too.
// What is left is the plugin's own wording, such as "Missing --items." or "TypeError: cannot read properties of
// undefined (reading <str>)".

// Words too common to hide: hiding them would only blur the plugin's own messages.
const COMMON = new Set(['main', 'master', 'develop', 'dev', 'src', 'app', 'apps', 'lib', 'libs', 'test', 'tests', 'feature', 'features', 'fix', 'delivery', 'deliveries', 'release', 'claude', 'zero', 'friction', 'zero-friction', 'node', 'user', 'users', 'home', 'root', 'work', 'code', 'project', 'projects', 'plugin', 'plugins', 'config', 'docs', 'spec', 'specs', 'packages', 'package', 'local', 'localhost', 'origin', 'head', 'true', 'false', 'none', 'null']);

// Names that are the plugin's or a tool's, not the project's, kept when a file name would otherwise be hidden.
const KEEP_FILES = new Set(['package.json', 'nx.json', 'tsconfig.json', 'config.json', 'hooks.json', 'plugin.json', 'plan.md', 'spec.md', 'glossary.md', 'SKILL.md', 'AGENTS.md', 'CLAUDE.md', 'GEMINI.md', 'CHANGES.md', 'CHANGELOG.md', 'settings.json', 'marketplace.json', 'friction-feedback.md', 'known-failures.json']);

const SECRET = /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_\w{20,}|glpat-[\w-]{16,}|xox[abprs]-[\w-]{10,}|sk-[\w-]{16,}|AKIA[0-9A-Z]{16}|ATATT[\w=-]{16,}|AIza[\w-]{20,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{4,})/g;
const SECRET_PAIR = /\b(token|password|passwd|pwd|secret|api[_-]?key|authorization|auth|cookie|session)\b(\s*[:=]\s*|\s+)(bearer\s+|basic\s+)?[^\s,;]+/gi;
const URL = /\b[a-z][\w+.-]*:\/\/[^\s'"`)<>\]]+/gi;
const SSH = /\b[\w.-]+@[\w.-]+:[\w./~-]+/g;
const EMAIL = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g;
const WIN_PATH = /\b[A-Za-z]:[\\/][^\s'"`)<>|]*/g;
const UNC_PATH = /\\\\[^\s'"`)<>|]+/g;
const ABS_PATH = /(^|[\s'"`(=:,[])(?:~|\.{1,2})?\/[^\s'"`)<>,;\]]*/g;
const REL_PATH = /\b[\w@.-]+(?:[\\/][\w@.-]+)+\b/g;
const FILE = /\b[\w@-][\w.@-]*\.[A-Za-z][A-Za-z0-9]{0,5}\b/g;
const QUOTED = /'[^'\n]{0,300}'|"[^"\n]{0,300}"|`[^`\n]{0,300}`|‘[^’\n]{0,300}’|“[^”\n]{0,300}”/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const HASH = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/gi;
const IP = /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g;
const ISSUE_KEY = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/g;
const LONG_NUMBER = /\b\d{4,}\b/g;
const PLUGIN_PATH = /^(?:scripts|hooks|skills|agents|stacks|workflows|dev)\/[\w./-]+$/;

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The words that name this project or machine (folder, remote, package, branch, user, host), split into their parts,
// without the common ones. `parts` is a list of raw strings such as "acme/customer-portal" or "feat/DEV-12-login".
export function projectWords(parts = []) {
  const out = new Set();
  for (const p of parts) {
    if (!p) continue;
    const whole = String(p).trim();
    if (whole.length >= 3 && !COMMON.has(whole.toLowerCase())) out.add(whole);
    for (const w of whole.split(/[\s/\\:@._+-]+/)) if (w.length >= 3 && !COMMON.has(w.toLowerCase()) && !/^\d+$/.test(w)) out.add(w);
  }
  return [...out].sort((a, b) => b.length - a.length);
}

// One line of text with nothing of the project left. `words` come from projectWords; `max` bounds the result.
export function scrub(text, { words = [], max = 240 } = {}) {
  let s = String(text ?? '').replace(/\r?\n+/g, ' ');
  s = s.replace(SECRET, '<secret>').replace(SECRET_PAIR, (_, k) => `${k}=<secret>`);
  s = s.replace(URL, '<url>').replace(SSH, '<url>').replace(EMAIL, '<email>');
  s = s.replace(QUOTED, '<str>');
  s = s.replace(UNC_PATH, '<path>').replace(WIN_PATH, '<path>').replace(ABS_PATH, (_, pre) => `${pre}<path>`);
  s = s.replace(REL_PATH, (m) => (PLUGIN_PATH.test(m) ? m : '<path>'));
  s = s.replace(FILE, (m) => (KEEP_FILES.has(m) || /\.mjs$/.test(m) && /^[a-z][\w-]*\.mjs$/.test(m) ? m : '<file>'));
  for (const w of words) s = s.replace(new RegExp(`(?<![\\w-])${escape(w)}(?![\\w-])`, 'gi'), '<name>');
  s = s.replace(UUID, '<id>').replace(IP, '<ip>').replace(ISSUE_KEY, '<key>').replace(HASH, '<hash>').replace(LONG_NUMBER, '<n>');
  s = s.replace(/[^\s]*[^\x00-\x7e][^\s]*/g, '<x>').replace(/[\x00-\x1f\x7f]+/g, ' ');
  s = s.replace(/(<(\w+)>)(?:[\s,]*<\2>)+/g, '$1').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…`.replace(/[^\x20-\x7e]/g, '') : s;
}

// Only what scrub can leave: printable ASCII, no quote marks, no path separator run outside a plugin path.
export function looksClean(s) {
  if (typeof s !== 'string' || s.length > 240 || /[^\x20-\x7e]/.test(s) || /["'`]/.test(s) || /@[\w-]+\./.test(s)) return false;
  return !s.split(/\s+/).some((t) => /[\\/]/.test(t) && !PLUGIN_PATH.test(t.replace(/[):,.;]+$/, '').replace(/:\d+$/, '')) && !/^<\w+>$/.test(t) && t !== '/' && !/^--?[\w/-]+$/.test(t));
}

// A JS error as the plugin sees it: its class, its cleaned message and the plugin's own frames (file:line), which
// are public code. Frames outside the plugin are dropped.
export function crashSignature(err, pluginRoot, opts = {}) {
  const name = err?.name || 'Error';
  const message = scrub(err?.message ?? String(err), { ...opts, max: 160 });
  const root = String(pluginRoot || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const frames = [];
  for (const line of String(err?.stack || '').split('\n').slice(1)) {
    const m = line.replace(/\\/g, '/').match(/\(?(?:file:\/\/)?([^()\s]+?):(\d+):\d+\)?\s*$/);
    if (!m || !root) continue;
    const file = m[1].startsWith(root + '/') ? m[1].slice(root.length + 1) : null;
    if (file && PLUGIN_PATH.test(file)) frames.push(`${file}:${m[2]}`);
    if (frames.length >= 3) break;
  }
  return { signature: scrub(`${name}: ${message}`, opts), frames };
}
