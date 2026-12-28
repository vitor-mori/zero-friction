// Known failures still failing are named once per session, so the report says the check is not clean.
import { bumpCounter } from '../../../scripts/lib/hookio.mjs';

export function knownNote({ key, stop }, accepted) {
  const ids = [...new Set(accepted.map((a) => a.id))].sort();
  if (!ids.length || bumpCounter('known', `${key}-${ids.join('-')}`) > 1) return;
  const list = [...new Map(accepted.map((a) => [a.id, a])).values()].map((a) => `- ${a.id}: ${a.reason} (accepted ${a.since}${a.by ? ` by ${a.by}` : ''}, until ${a.expires})`).join('\n');
  stop(`The checks fail only with failures the person accepted as outside this work (this note shows once and does not block again):\n${list}\n\nSay in your report, in one line, that they still fail and are handled apart. Do not try to fix them here. Then end with one line about it; do not resend your report or repeat a question.`);
}
