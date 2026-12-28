// Checks left unrun for time: named once per session and set of checks, so the report does not call them passed.
import { bumpCounter } from '../../../scripts/lib/hookio.mjs';

export function skippedNote({ key, stop }, skipped) {
  const list = [...new Set(skipped)];
  if (!list.length || bumpCounter('skipped-for-time', `${key}-${list.join('|')}`) > 1) return;
  stop(`These checks did not run, or did not finish, in the time the exit hook has (this note shows once):\n${list.map((c) => `- ${c}`).join('\n')}\n\nRun them yourself on the files you changed before your report says they pass, or say in the report that they did not run. Then end with one line about it; do not resend your report or repeat a question.`);
}
