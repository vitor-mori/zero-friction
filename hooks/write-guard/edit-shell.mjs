// Shell commands that edit source files in place, which the per-file format and lint hook never sees: sed or perl
// in place, and a node or python script that writes files. Both sessions of one delivery edited this way (and python
// is often missing on Windows). Turned away every time, until the command carries its reason.
import { deny } from '../../scripts/lib/hookio.mjs';
import { loadConfig } from '../../scripts/lib/config.mjs';
import { SED_I, PERL_I } from './shell-writes.mjs';
import { inlineCode } from './command-parts.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { scriptRun, EXEMPT, checkoutsOf, isScratch, hasFileChecks, fileChecked } from './scratch.mjs';
import { recordReasonedEdit } from './reason-edits.mjs';

const EDIT_SHELL = [
  [SED_I, 'sed -i'], [PERL_I, 'perl -i'],
];
const NODE_WRITES = /\b(writeFileSync|appendFileSync|writeFile|appendFile|renameSync|copyFileSync)\b/;
const PY_WRITES = /\bopen\([^)]*['"][wa]\+?['"]|\.write_text\(|\.write_bytes\(/;

// The kind of edit, or null.
export function editShell(cmd, { inPlace = true } = {}) {
  const c = String(cmd || '');
  const hit = inPlace && EDIT_SHELL.find(([rx]) => rx.test(c));
  if (hit) return hit[1];
  if (inlineCode(c, 'node', '-e|--eval|-p|--print').some((x) => NODE_WRITES.test(x))) return 'node writing files';
  if (inlineCode(c, 'python3?', '-c').some((x) => PY_WRITES.test(x))) return 'python writing files';
  return null;
}

// The commands of a command line, split on ; && || | and line ends outside quotes.
function splitCommands(c) {
  const out = []; let cur = ''; let q = '';
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (q) { cur += ch; if (ch === q && (q === "'" || c[i - 1] !== '\\')) q = ''; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === ';' || ch === '\n' || ch === '|' || (ch === '&' && c[i + 1] === '&')) { out.push(cur); cur = ''; if (c[i + 1] === ch) i++; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}

// The words of one shell command, quotes taken off; a word that holds `$` or a backtick (a variable, a substitution)
// keeps a mark so it is never read as a known path.
// An unquoted backslash (an escaped space, `x\ y`) also makes the word unknown: it splits where the shell does not.
function words(segment) {
  const out = [];
  for (const m of segment.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)) {
    if (m[3] !== undefined) out.push(/[$`\\]/.test(m[3]) ? { w: m[3], unknown: true } : { w: m[3] });
    else if (m[1] !== undefined) out.push(/[$`]/.test(m[1]) ? { w: m[1], unknown: true } : { w: m[1], quoted: true });
    else out.push({ w: m[2], quoted: true });
  }
  return out;
}

// A redirection word (`2>/dev/null`, `>out`, `&>log`, `<in`): the operator alone takes the next word as its target.
const REDIRECT = /^(?:\d*|&)(?:>>?|<<?|>&|<&)(.*)$/;
// A sed program that writes or runs on its own (the w and W commands, the s flag w, e): it reaches files other than
// its targets, so the call is never "only scratch files".
const SED_WRITES = /(?:^|[;{}\n]|\s)\s*[\d,$!]*\s*[wWe](?:\s|$)|(?:^|[;{}\n\s])s(.)(?:\\.|(?!\1).)*\1(?:\\.|(?!\1).)*\1[gpIiMm\d]*[we]/;
const PERL_WRITES = /\bopen\b|\bsystem\b|\bexec\b|`|\bqx\b|\brename\b|\bunlink\b/;

// The path a target resolves to, links followed (a link in the system temp to a file of the checkout edits that file).
function realTarget(cwd, w) {
  const abs = path.resolve(cwd, w);
  try { return fs.realpathSync(abs); } catch {}
  try { return path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs)); } catch { return abs; }
}

// The files a sed or perl call edits in place: { files: [absolute], unknown } (unknown: a target the guard cannot
// read, such as a variable, or a `cd` earlier in the command). Null when no part of the command edits in place.
export function inPlaceTargets(cmd, cwd) {
  const c = String(cmd || '');
  const segments = splitCommands(c);
  const moved = /(?:^|[;&|(\s])(?:cd|pushd)\s/.test(c);
  let found = false; let unknown = false; const files = [];
  for (const seg of segments) {
    const sed = SED_I.test(seg); const perl = PERL_I.test(seg);
    if (!sed && !perl) continue;
    found = true;
    const t = words(seg);
    let i = t.findIndex((x) => !x.quoted && /(^|\/)(sed|gsed|perl)(\.exe)?$/.test(x.w));
    if (i < 0) { unknown = true; continue; }
    const tool = /perl/.test(t[i].w) ? 'perl' : 'sed';
    let program = false; const rest = []; const code = [];
    for (i++; i < t.length; i++) {
      const { w } = t[i];
      if (!t[i].quoted) {
        const r = w.match(REDIRECT);
        if (r) { if (!r[1]) i++; continue; }
      }
      if (w === '--') { rest.push(...t.slice(i + 1)); break; }
      if (!t[i].quoted && w.startsWith('-') && w.length > 1) {
        if (tool === 'sed') {
          // --follow-symlinks writes through a link to wherever it points; a script file (-f) is a program the guard
          // cannot read.
          if (w === '--follow-symlinks' || /^--file(=|$)/.test(w)) unknown = true;
          if (/^--(expression|file)$/.test(w)) { program = true; if (t[i + 1]) code.push(t[i + 1].w); i++; continue; }
          if (/^--(expression|file)=/.test(w)) { program = true; code.push(w.replace(/^--\w+=/, '')); continue; }
          if (w === '--line-length') { i++; continue; }
          if (w.startsWith('--')) continue;
          // A cluster such as -nE, -i.bak or -ne: i takes the rest as its suffix; e and f the rest, or the next word,
          // as the program; l the rest, or the next word, as a number.
          const cluster = w.slice(1);
          for (let k = 0; k < cluster.length; k++) {
            const ch = cluster[k];
            if (ch === 'i') { if (k === cluster.length - 1 && t[i + 1]?.quoted && t[i + 1].w === '') i++; break; }
            if (ch === 'e' || ch === 'f' || ch === 'l') {
              if (ch === 'f') unknown = true;
              const value = k === cluster.length - 1 ? t[i + 1]?.w : cluster.slice(k + 1);
              if (ch === 'e' && value !== undefined) code.push(value);
              if (ch !== 'l') program = true;
              if (k === cluster.length - 1) i++;
              break;
            }
          }
          continue;
        }
        // perl: a cluster that ends in e or E takes the next word as its code; -i takes the rest as a suffix.
        const cluster = w.slice(1);
        const e = cluster.search(/[eE]/); const ii = cluster.indexOf('i');
        if (e >= 0 && (ii < 0 || e < ii)) { program = true; code.push(e === cluster.length - 1 ? t[i + 1]?.w || '' : cluster.slice(e + 1)); if (e === cluster.length - 1) i++; }
        continue;
      }
      rest.push(t[i]);
    }
    if (!program && rest[0]) code.push(rest[0].w);
    if (code.some((x) => (tool === 'sed' ? SED_WRITES : PERL_WRITES).test(x))) unknown = true;
    const targets = program ? rest : rest.slice(1);
    for (const x of targets) {
      if (x.unknown || (moved && !path.isAbsolute(x.w))) { unknown = true; continue; }
      files.push(realTarget(cwd, x.w));
    }
  }
  return found ? { files, unknown } : null;
}

// The reason a session gives for editing by script, which lets that one command through: the env assignment
// ZF_EDIT_REASON="..." in front of the command. Turning a command away only once let every later one through with no
// reason, and the sessions took that as leave.
export const REASON = /\bZF_EDIT_REASON=("[^"]{8,}"|'[^']{8,}'|\S{8,})/;

// A Bash call that edits in place, or runs a scratch script that writes files, in a set-up project.
// With its reason the command goes through, and its start is noted so lint-file.mjs formats and lints what it changed.
// Only in a project whose files the format and lint hook checks (commands.formatFile or lintFile): with none, an edit
// by shell skips nothing. A sed or perl edit counts only when one of its targets is in a checkout and a formatFile or
// lintFile glob matches it (targets the guard cannot read count).
const MAY_EDIT = /\b(sed|gsed|perl|node|python3?|bun|deno|tsx|ts-node)\b/;
export function shellEditRule(cwd, cmd, input = {}) {
  if (!MAY_EDIT.test(cmd || '')) return;
  let root = null, configured = false, config = null;
  try { ({ root, configured, config } = loadConfig(cwd)); } catch {}
  // Every time, until the command carries its reason: a second try with no reason is the same edit.
  if (!configured || !hasFileChecks(config)) return;
  if (REASON.test(cmd || '')) { try { recordReasonedEdit({ ...input, tool_input: { ...(input.tool_input || {}), command: cmd } }, cwd, root); } catch {} return; }
  let list = null;
  const checkouts = () => (list ??= checkoutsOf(root));
  // sed or perl on files outside every checkout (a scratch file in the system temp) edits nothing of the project: a
  // session once lost a batch of commands to a denied `sed -i` on its own scratch file. Nor does one on a file no
  // formatFile or lintFile glob matches.
  const targets = inPlaceTargets(cmd, cwd);
  const checked = !targets || targets.unknown || targets.files.some((f) => !isScratch(f, checkouts(), []) && fileChecked(config, f, checkouts()));
  const kind = editShell(cmd, { inPlace: checked });
  if (kind) deny(`Edit files with the Edit and Write tools, not with ${kind}: the format and lint hook checks only what those tools write (base rule 6). If the edit tools really cannot make this change (hundreds of files, a binary, a generated set), put the reason in front of the command, ZF_EDIT_REASON="<why the edit tools cannot do it>" <command>, say it in your report, then run the project's lint on every file it changed.`);
  const script = scriptRun(cmd, cwd, root, { exempt: EXEMPT(), checkouts });
  if (script) deny(`${script} writes files, and running it edits the project where the format and lint hook never looks (base rule 6). Make the edits with the Edit and Write tools instead. If a script really is the way, add a comment "zf-edit-reason: <why>" to it or put ZF_EDIT_REASON="<why>" in front of the command, say it in your report, then run the project's lint on every file it changed.`);
}
