// What a failure looks like once nothing of the project or the person is left in it. Used when an event is recorded
// (only the cleaned text is ever written) and again by the relay before it opens an issue.
//
// The approach is to remove, not to pick out: every path, link, address, quoted value, key, hash, long number and
// word that names the project or the machine becomes a placeholder, then anything that is not plain ASCII goes too.
// With a vocabulary (vocab.mjs), every word the plugin's own code never uses becomes <w> as well (a hyphenated
// compound is kept only whole), and a path is kept only when it is one of the plugin's files. What is left is the
// plugin's own wording, such as "Missing --items." or "TypeError: Cannot read properties of undefined (reading <str>)".
// The text ends up in a public GitHub issue, so what GitHub would act on goes too: @ (a mention) becomes <at>, # before
// a digit (a link to an issue) becomes <n>, and | (a table cell) becomes /.

// Words too common to hide: hiding them would only blur the plugin's own messages.
const COMMON = new Set(['main', 'master', 'develop', 'dev', 'src', 'app', 'apps', 'lib', 'libs', 'test', 'tests', 'feature', 'features', 'fix', 'delivery', 'deliveries', 'release', 'claude', 'zero', 'friction', 'zero-friction', 'node', 'user', 'users', 'home', 'root', 'work', 'code', 'project', 'projects', 'plugin', 'plugins', 'config', 'docs', 'spec', 'specs', 'packages', 'package', 'local', 'localhost', 'origin', 'head', 'true', 'false', 'none', 'null']);

// Names that are the plugin's or a tool's, not the project's, kept when a file name would otherwise be hidden.
const KEEP_FILES = new Set(['package.json', 'nx.json', 'tsconfig.json', 'config.json', 'hooks.json', 'plugin.json', 'plan.md', 'spec.md', 'glossary.md', 'SKILL.md', 'AGENTS.md', 'CLAUDE.md', 'GEMINI.md', 'CHANGES.md', 'CHANGELOG.md', 'settings.json', 'marketplace.json', 'friction-feedback.md', 'known-failures.json']);

const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const SECRET = /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_\w{20,}|glpat-[\w-]{16,}|xox[abprs]-[\w-]{10,}|sk-[\w-]{16,}|sk_(?:live|test)_\w{10,}|[rp]k_(?:live|test)_\w{10,}|npm_\w{20,}|hf_\w{20,}|AKIA[0-9A-Z]{16}|ATATT[\w=-]{16,}|AIza[\w-]{20,}|eyJ[\w-]{8,}(?:\.[\w-]{4,}){0,2})/g;
const BEARER = /\b(bearer|basic)\s+[^\s,;]+/gi;
// A key and its value where the key names a secret: the key alone (password: x, token hunter2x, with a value that
// looks made up: a digit or 16 characters), or inside a longer name with : or = (DB_PASSWORD=x, session_id: x), or a
// flag (--token x). "token budget reached" and "sessions: 3" stay, being the plugin's own wording.
const SECRET_PAIR = /(?<![A-Za-z0-9_-])(token|password|passwd|pwd|secret|api[_-]?key|authorization|credentials?)\s+(?=\S*\d|\S{16,})[^\s,;<]+/gi;
const SECRET_NAMED = /(?<![A-Za-z0-9])([A-Za-z0-9_-]*(?:token|password|passwd|pwd|secret|key|session|auth|cookie|credential)[A-Za-z0-9_-]*)\s*[:=]\s*[^\s,;]+/gi;
const SECRET_NAME = /[_-]|^(?:token|password|passwd|pwd|secret|apikey|authorization|credentials?)$/i;
const SECRET_FLAG = /(--[\w-]*(?:token|password|passwd|secret|key|auth))(?:\s+|=)(?!-)[^\s,;]+/gi;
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
// An IPv6 address: at least one :: or eight groups.
const IP6 = /(?<![\w:])(?=[0-9a-f:]*::|(?:[0-9a-f]{1,4}:){7}[0-9a-f])[0-9a-f]{0,4}(?::{1,2}[0-9a-f]{1,4}){1,7}(?:::)?(?![\w:])|(?<![\w:])[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}::(?![\w:])/gi;
const CLOCK = /(?<![:\d])\b\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\b/g;
// Digits in groups joined by -: an identity or phone number, a date, a range.
const DIGIT_GROUPS = /\b\d+(?:-\d+)+\b/g;
const ISSUE_REF = /#\d+/g;
const ISSUE_KEY = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/g;
const LONG_NUMBER = /\b\d{4,}\b/g;
const PLUGIN_PATH = /^(?:scripts|hooks|workflows)\/[\w./-]+$/;
const isPluginPath = (m, vocab) => { const f = m.replace(/:\d+$/, ''); return PLUGIN_PATH.test(f) && !f.includes('..') && (!vocab || vocab.files.has(f)); };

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
// Replaces outside the plugin's paths and the placeholders already put in, so a project word that is also a folder
// of the plugin (scripts, hooks) never breaks one of its paths.
const outsidePaths = (s, fn) => s.split(/(<\w+>|\b(?:scripts|hooks|workflows)\/[\w./-]+)/).map((part, i) => (i % 2 ? part : fn(part))).join('');
const WORD = /[A-Za-z][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*/g;
const known = (w, vocab) => w.split('_').every((x) => x.length <= 2 || /^\d+$/.test(x) || vocab.words.has(x.toLowerCase()));

export function scrub(text, { words = [], vocab = null, max = 240 } = {}) {
  let s = String(text ?? '').replace(PRIVATE_KEY, '<secret>').replace(/\r?\n+/g, ' ').replace(/\|/g, '/');
  s = s.replace(SECRET, '<secret>').replace(BEARER, '$1 <secret>').replace(SECRET_FLAG, '$1 <secret>').replace(SECRET_NAMED, (m, name) => (SECRET_NAME.test(name) ? `${name}=<secret>` : m)).replace(SECRET_PAIR, (_, k) => `${k}=<secret>`);
  s = s.replace(URL, '<url>').replace(SSH, '<url>').replace(EMAIL, '<email>');
  s = s.replace(QUOTED, '<str>');
  s = s.replace(UNC_PATH, '<path>').replace(WIN_PATH, '<path>').replace(ABS_PATH, (_, pre) => `${pre}<path>`);
  s = s.replace(REL_PATH, (m) => (isPluginPath(m, vocab) ? m : '<path>'));
  s = s.replace(FILE, (m) => (KEEP_FILES.has(m) || /\.mjs$/.test(m) && /^[a-z][\w-]*\.mjs$/.test(m) ? m : '<file>'));
  if (words.length) s = outsidePaths(s, (part) => { for (const w of words) part = part.replace(new RegExp(`(?<![\\w-])${escape(w)}(?![\\w-])`, 'gi'), '<name>'); return part; });
  s = s.replace(UUID, '<id>').replace(IP6, '<ip>').replace(IP, '<ip>').replace(CLOCK, '<time>').replace(ISSUE_KEY, '<key>').replace(HASH, '<hash>').replace(DIGIT_GROUPS, '<n>').replace(ISSUE_REF, '<n>').replace(LONG_NUMBER, '<n>');
  s = s.replace(/@/g, '<at>');
  s = s.replace(/[^\s]*[^\x00-\x7e][^\s]*/g, '<x>').replace(/[\x00-\x1f\x7f]+/g, ' ');
  if (vocab) {
    // A compound (acme-internal-sdk) is kept only whole, so known parts never carry an unknown one through; the
    // dashes of a flag (--items) are not part of the word.
    s = outsidePaths(s, (part) => part.replace(WORD, (w) => ((w.includes('-') ? vocab.compounds?.has(w.toLowerCase()) : known(w, vocab)) ? w : '<w>')));
  }
  s = s.replace(/(<(\w+)>)(?:[\s,]*<\2>)+/g, '$1').replace(/\s+/g, ' ').trim();
  // Cut at a word boundary, so cleaning the result again leaves it as it is (the relay checks that).
  if (s.length > max) { s = s.slice(0, max); const i = s.lastIndexOf(' '); if (i > max / 2) s = s.slice(0, i); s = s.replace(/[\s<][^\s>]*$/, (m) => (m.includes('>') ? m : '')).trim(); }
  return s;
}

// Only what scrub can leave: printable ASCII, no quote marks, no @, # before a digit or |, no path separator run
// outside a plugin path.
export function looksClean(s, { vocab = null } = {}) {
  if (typeof s !== 'string' || s.length > 240 || /[^\x20-\x7e]/.test(s) || /["'`@|]/.test(s) || /#\d/.test(s)) return false;
  return !s.split(/\s+/).some((t) => /[\\/]/.test(t) && !isPluginPath(t.replace(/[():,.;]+$/, '').replace(/^\(/, ''), vocab) && !/^<\w+>[.,;:)]*$/.test(t) && t !== '/');
}

// A JS error as the plugin sees it: its class, its cleaned message and the plugin's own frames (file:line), which
// are public code. Frames outside the plugin are dropped.
export function crashSignature(err, pluginRoot, opts = {}) {
  const name = err?.name || 'Error';
  // A failed child process carries its whole command line and output in the message: keep only the program and code.
  const child = err && (Array.isArray(err.output) || err.cmd || err.spawnargs || /^spawn/.test(err.syscall || ''));
  const firstProgram = (line) => String(line || '').trim().split(/\s+/).find((t) => t && !/^\w+=/.test(t)) || '';
  const program = child ? (err.path || err.spawnfile || firstProgram(err.cmd) || firstProgram(String(err.message || '').replace(/^Command failed:\s*/, '').split('\n')[0]) || 'a command').split(/[\\/]/).pop() : null;
  const raw = program ? `Command failed: ${program}${err.status != null ? ` (exit ${err.status})` : err.code ? ` (${err.code})` : ''}` : err?.message ?? String(err);
  const message = scrub(raw, { ...opts, max: 160 });
  const root = String(pluginRoot || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const frames = [];
  for (const line of String(err?.stack || '').split('\n').slice(1)) {
    const m = line.replace(/\\/g, '/').match(/\(?(?:file:\/\/)?([^()\s]+?):(\d+):\d+\)?\s*$/);
    if (!m || !root) continue;
    const file = m[1].startsWith(root + '/') ? m[1].slice(root.length + 1) : null;
    if (file && isPluginPath(file, opts.vocab)) frames.push(`${file}:${m[2]}`);
    if (frames.length >= 3) break;
  }
  return { signature: scrub(`${name}: ${message}`, opts), frames };
}
