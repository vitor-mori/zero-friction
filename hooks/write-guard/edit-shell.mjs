// Shell commands that edit source files in place, which the per-file format and lint hook never sees: sed or perl
// in place, and a node or python script that writes files. Both sessions of one delivery edited this way (and python
// is often missing on Windows). Turned away every time, until the command carries its reason.
import { deny } from '../../scripts/lib/hookio.mjs';
import { loadConfig } from '../../scripts/lib/config.mjs';
import { SED_I, PERL_I } from './shell-writes.mjs';
import { inlineCode, unquoted } from './command-parts.mjs';
import fs from 'node:fs';
import os from 'node:os';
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

// The commands of a command line, split on ; && || | and line ends outside quotes: { text, op } with the operator
// that follows each one ('' after the last).
function splitCommands(c) {
  const out = []; let cur = ''; let q = '';
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (q) { cur += ch; if (ch === q && (q === "'" || c[i - 1] !== '\\')) q = ''; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === ';' || ch === '\n' || ch === '|' || (ch === '&' && c[i + 1] === '&')) {
      const op = c[i + 1] === ch ? ch + ch : ch;
      out.push({ text: cur, op }); cur = ''; if (c[i + 1] === ch) i++; continue;
    }
    cur += ch;
  }
  out.push({ text: cur, op: '' });
  return out;
}

// The folder a `cd` or `pushd` segment moves to, when the guard can be sure of it: one literal absolute path (or ~,
// ~/… for the home folder), followed by &&, so the commands after it run only once it has moved there. Undefined when
// the segment is no cd; null when it is one whose folder the guard cannot know (a variable, a relative path, `cd -`,
// a cd that may fail and let the next command run where it was, one in a pipe or a subshell).
function cdTarget(seg) {
  const t = words(seg.text.trim());
  if (!t.length) return undefined;
  if (t[0].quoted || !/^(cd|pushd|popd)$/.test(t[0].w)) {
    return t.some((x, k) => k > 0 && !x.quoted && /^(cd|pushd|popd)$/.test(x.w)) || /(?:^|[(\s])\(?(?:cd|pushd|popd)\s/.test(seg.text) ? null : undefined;
  }
  if (t[0].w === 'popd' || t.length !== 2 || seg.op !== '&&') return null;
  const x = t[1];
  // A glob or a brace list picks its folder when the shell expands it (cd /tmp/* can land anywhere under /tmp).
  if (x.unknown || (!x.quoted && /[*?[]|\{[^}]*(,|\.\.)/.test(x.w))) return null;
  let dir = x.w;
  if (!x.quoted && (dir === '~' || dir.startsWith('~/'))) dir = path.join(os.homedir(), dir.slice(1));
  return path.isAbsolute(dir) && !dir.startsWith('~') ? path.resolve(dir) : null;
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
export const SED_WRITES = /(?:^|[;{}\n]|\s)\s*[\d,$!]*\s*[wWe](?:\s|$)|(?:^|[;{}\n\s])s(.)(?:\\.|(?!\1).)*\1(?:\\.|(?!\1).)*\1[gpIiMm\d]*[we]/;
const PERL_WRITES = /\bopen\b|\bsystem\b|\bexec\b|`|\bqx\b|\brename\b|\bunlink\b/;

// The path a target resolves to, links followed (a link in the system temp to a file of the checkout edits that file).
// Resolved one part at a time, as the system does: a `..` after a link climbs from the link's target, not from the
// folder that holds the link, and a part that does not exist yet (a new file, a folder made later in the same command)
// keeps the links of the parts before it resolved. A link that points nowhere yet is followed too: writing to it
// creates its target.
export function realTarget(cwd, w, depth = 0) {
  const joined = path.isAbsolute(w) ? String(w) : `${cwd}${path.sep}${w}`;
  const { root } = path.parse(joined);
  const parts = joined.slice(root.length).split(/[\\/]+/).filter(Boolean);
  let cur = root;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p === '.') continue;
    if (p === '..') { cur = path.dirname(cur); continue; }
    const next = path.join(cur, p);
    let link = null;
    try { if (fs.lstatSync(next).isSymbolicLink()) link = fs.readlinkSync(next); } catch {}
    if (link !== null && depth < 40) {
      const rest = parts.slice(i + 1).join(path.sep);
      const target = path.isAbsolute(link) ? link : `${cur}${path.sep}${link}`;
      return realTarget('/', rest ? `${target}${path.sep}${rest}` : target, depth + 1);
    }
    cur = next;
  }
  return cur;
}

// Each command of a command line with the folder it runs in: { text, op, dir, cd } (dir null when the guard cannot
// be sure of it; cd true for a cd, pushd or popd). The folder is `cwd` at the start; after `cd /literal/absolute/path`
// reached only through && from the start of its list, it is that folder for the commands joined to it by && or a pipe.
// After any other operator the cd may have failed, so the folder is lost for the rest of the line; a subshell or a
// command sent to the background (where a cd does not last) loses it at the first cd.
export function segmentFolders(cmd, cwd) {
  const c = String(cmd || '');
  const segments = splitCommands(c);
  const u = unquoted(c).replace(/\$\([^()]*\)/g, '');
  const subshell = /[()]/.test(u) || /(?<![&>|])&(?![&>])/.test(u);
  let dir = cwd; let state = 'start';
  return segments.map(({ text, op }, k) => {
    const before = k ? segments[k - 1].op : '';
    if (state === 'moved' && !['&&', '|'].includes(before)) state = 'lost';
    const moveTo = cdTarget({ text, op });
    if (moveTo !== undefined) {
      if (moveTo && !subshell && state !== 'lost' && ['', ';', '\n', '&&'].includes(before)) { dir = moveTo; state = 'moved'; } else state = 'lost';
      return { text, op, dir: state === 'lost' ? null : dir, cd: true };
    }
    return { text, op, dir: state === 'lost' ? null : dir, cd: false };
  });
}

// The words of one shell command, as the guard reads them (see words below).
export const commandWords = (segment) => words(segment);

// The files a sed or perl call edits in place: { files: [absolute], unknown } (unknown: a target the guard cannot
// read, such as a variable, or a relative one after a `cd` whose folder it cannot know). Relative targets after
// `cd /literal/absolute/path &&` resolve against that folder (segmentFolders): a session that moved to its scratch
// folder and edited check.cjs there was turned away. Null when no part of the command edits in place.
export function inPlaceTargets(cmd, cwd) {
  let found = false; let unknown = false; const files = [];
  for (const { text: seg, dir, cd } of segmentFolders(cmd, cwd)) {
    if (cd) continue;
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
      if (x.unknown || (dir === null && !path.isAbsolute(x.w))) { unknown = true; continue; }
      files.push(realTarget(dir ?? cwd, x.w));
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
