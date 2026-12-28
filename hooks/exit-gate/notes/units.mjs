// New files without a folder or test of their own, or over the project's line limit (checks/new-units.mjs): once per
// file and session, for the session and for the agent that wrote them.
import { readState, writeState } from '../../../scripts/lib/hookio.mjs';
import { newUnits } from '../../../scripts/checks/new-units.mjs';

export function unitsCheck({ root, config, gateBase, files, key, stop }) {
  let r;
  try { r = newUnits(root, config, { base: gateBase }); } catch { return; }
  const mine = r.items.filter((i) => i.status === 'missing' && files.includes(i.file) && readState('units-shown', `${key}-${i.kind}-${i.file}`, 0) === 0).slice(0, 8);
  if (!mine.length) return;
  for (const i of mine) writeState('units-shown', `${key}-${i.kind}-${i.file}`, 1);
  stop(`New files that break the base rule "every new unit gets a folder of its own", or have no test, or pass the line limit (this note shows once per file):\n${mine.slice(0, 8).map((i) => `- ${i.kind}: ${i.file}: ${i.why}`).join('\n')}\n\nFix them now, or say in your report, in one line each, why one stays. Then end with one line about it; do not resend your report or repeat a question.`);
}
