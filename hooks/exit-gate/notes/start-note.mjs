// A worktree that could not start from the remote (no network, an SSH key refused) says so once: the agent's
// report then tells the person the work may sit on an old base.
import fs from 'node:fs';
import path from 'node:path';
import { bumpCounter } from '../../../scripts/lib/hookio.mjs';

export function startNote({ root, key, stop }) {
  try {
    const slot = JSON.parse(fs.readFileSync(path.join(root, '.zf-slot'), 'utf8'));
    if (!slot.note || bumpCounter('start-note', `${key}-${slot.note}`) > 1) return;
    stop(`This worktree did not start where the plugin wanted: ${slot.note}. Say it in your report in one line, so the person knows the branch may sit on an old base. Then end with one line about it; do not resend your report or repeat a question.`);
  } catch {}
}
