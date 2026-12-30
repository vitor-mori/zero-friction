// A shell edit let through with its reason (ZF_EDIT_REASON="..." <command>) still skipped the format and lint hook,
// which reads only what the edit tools write: 41 such commands in one session left their files unformatted until the
// exit gate. The write guard notes when such a command starts (and the sed or perl targets it names); after it ran,
// lint-file.mjs formats and lints the project files it changed: the named targets, and the files git shows as changed
// whose content differs from what they held when the command started (a script's own targets cannot be read from the
// command). By content, not file time: another agent's edits in the same checkout before the command are not its.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readState, writeState } from '../../scripts/lib/hookio.mjs';
import { tryGit, zList } from '../../scripts/lib/run.mjs';
import { REASON, inPlaceTargets } from './edit-shell.mjs';

export const MAX_FILES = 40;

const keyOf = (input) => `${input.session_id || 'nosession'}-${input.tool_use_id || crypto.createHash('sha1').update(String(input.tool_input?.command || '')).digest('hex').slice(0, 16)}`;

const MAX_SNAPSHOT = 5000;
const MAX_BYTES = 8 * 1024 * 1024;

// The files git shows as changed or untracked in `root`, relative, with a hash of what each holds now ('' for one that
// is gone; size and time for one too large to read).
export function contentSnapshot(root) {
  const names = [...new Set([...zList(tryGit(['diff', '-z', '--name-only', 'HEAD'], root)), ...zList(tryGit(['ls-files', '-z', '--others', '--exclude-standard'], root))])]
    .filter((f) => !f.startsWith('.zero-friction/')).slice(0, MAX_SNAPSHOT);
  const out = {};
  for (const f of names) {
    const abs = path.join(root, f);
    try {
      const st = fs.statSync(abs);
      out[f] = st.size > MAX_BYTES ? `big:${st.size}:${st.mtimeMs}` : crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex');
    } catch { out[f] = ''; }
  }
  return out;
}

// PreToolUse: the start of a command that carries its reason, with the content of every file already changed.
export function recordReasonedEdit(input = {}, cwd, root) {
  const cmd = String(input.tool_input?.command || '');
  if (!root || !REASON.test(cmd)) return;
  const t = inPlaceTargets(cmd, cwd);
  writeState('edit-reason', keyOf(input), { at: Date.now(), root, targets: t?.files || [], before: contentSnapshot(root) });
}

// PostToolUse: the project files that command changed, relative to its root: { root, files, more } or null.
export function reasonedFiles(input = {}) {
  const cmd = String(input.tool_input?.command || '');
  if (!REASON.test(cmd)) return null;
  const rec = readState('edit-reason', keyOf(input));
  const cwd = input.cwd || process.cwd();
  const root = rec?.root || tryGit(['rev-parse', '--show-toplevel'], cwd);
  if (!root) return null;
  const inRoot = (abs) => { const r = path.relative(root, abs); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r.split(path.sep).join('/') : null; };
  const out = new Set();
  for (const abs of rec?.targets || inPlaceTargets(cmd, cwd)?.files || []) { const r = inRoot(abs); if (r && fs.existsSync(abs)) out.add(r); }
  if (rec?.before) {
    for (const [f, hash] of Object.entries(contentSnapshot(root))) if (hash && rec.before[f] !== hash) out.add(f);
  }
  const files = [...out].sort();
  return { root, files: files.slice(0, MAX_FILES), more: Math.max(0, files.length - MAX_FILES) };
}
