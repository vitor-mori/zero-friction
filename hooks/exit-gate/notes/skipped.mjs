// Checks left unrun for time: named once per session and set of checks, so the report does not call them passed.
import { bumpCounter } from '../../../scripts/lib/hookio.mjs';
import { GO_ON } from '../closing.mjs';

export function skippedNote({ key, stop }, skipped) {
  const list = [...new Set(skipped)];
  if (!list.length || bumpCounter('skipped-for-time', `${key}-${list.join('|')}`) > 1) return;
  stop(`These checks did not run, or did not finish, in the time the exit hook has (this note shows once):\n${list.map((c) => `- ${c}`).join('\n')}\n\nRun them yourself now on the files you changed (they need nothing from the person); only one that cannot run here is named in the report as not run, with why. ${GO_ON}`);
}
