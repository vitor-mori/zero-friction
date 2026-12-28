// Shell commands that edit source files in place, which the per-file format and lint hook never sees: sed or perl
// in place, and a node or python script that writes files. Both sessions of one delivery edited this way (and python
// is often missing on Windows). Turned away every time, until the command carries its reason.
import { deny } from '../../scripts/lib/hookio.mjs';
import { loadConfig } from '../../scripts/lib/config.mjs';
import { SED_I, PERL_I } from './shell-writes.mjs';
import { inlineCode } from './command-parts.mjs';
import { scriptRun, EXEMPT, checkoutsOf } from './scratch.mjs';

const EDIT_SHELL = [
  [SED_I, 'sed -i'], [PERL_I, 'perl -i'],
];
const NODE_WRITES = /\b(writeFileSync|appendFileSync|writeFile|appendFile|renameSync|copyFileSync)\b/;
const PY_WRITES = /\bopen\([^)]*['"][wa]\+?['"]|\.write_text\(|\.write_bytes\(/;

// The kind of edit, or null.
export function editShell(cmd) {
  const c = String(cmd || '');
  const hit = EDIT_SHELL.find(([rx]) => rx.test(c));
  if (hit) return hit[1];
  if (inlineCode(c, 'node', '-e|--eval|-p|--print').some((x) => NODE_WRITES.test(x))) return 'node writing files';
  if (inlineCode(c, 'python3?', '-c').some((x) => PY_WRITES.test(x))) return 'python writing files';
  return null;
}

// The reason a session gives for editing by script, which lets that one command through: the env assignment
// ZF_EDIT_REASON="..." in front of the command. Turning a command away only once let every later one through with no
// reason, and the sessions took that as leave.
export const REASON = /\bZF_EDIT_REASON=("[^"]{8,}"|'[^']{8,}'|\S{8,})/;

// A Bash call that edits in place, or runs a scratch script that writes files, in a set-up project.
export function shellEditRule(cwd, cmd) {
  let root = null, configured = false;
  try { ({ root, configured } = loadConfig(cwd)); } catch {}
  // Every time, until the command carries its reason: a second try with no reason is the same edit.
  if (!configured || REASON.test(cmd || '')) return;
  const kind = editShell(cmd);
  if (kind) deny(`Edit files with the Edit and Write tools, not with ${kind}: the format and lint hook checks only what those tools write (base rule 6). If the edit tools really cannot make this change (hundreds of files, a binary, a generated set), put the reason in front of the command, ZF_EDIT_REASON="<why the edit tools cannot do it>" <command>, say it in your report, then run the project's lint on every file it changed.`);
  const script = scriptRun(cmd, cwd, root, { exempt: EXEMPT(), checkouts: checkoutsOf(root) });
  if (script) deny(`${script} writes files, and running it edits the project where the format and lint hook never looks (base rule 6). Make the edits with the Edit and Write tools instead. If a script really is the way, add a comment "zf-edit-reason: <why>" to it or put ZF_EDIT_REASON="<why>" in front of the command, say it in your report, then run the project's lint on every file it changed.`);
}
