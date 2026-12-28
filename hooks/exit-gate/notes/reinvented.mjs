// Classes named like one of the project's own components in a file that does not use it (checks/reinvented.mjs):
// once per file and component per session, for the session and for the agent that wrote them.
import { readState, writeState } from '../../../scripts/lib/hookio.mjs';
import { reinvented } from '../../../scripts/checks/reinvented.mjs';

export function reinventedCheck({ root, config, gateBase, files, key, stop }) {
  let r;
  try { r = reinvented(root, config, { base: gateBase, only: files }); } catch { return; }
  const mine = r.items.filter((i) => readState('reinvented-shown', `${key}-${i.file}-${i.component}`, 0) === 0).slice(0, 8);
  if (!mine.length) return;
  for (const i of mine) writeState('reinvented-shown', `${key}-${i.file}-${i.component}`, 1);
  stop(`What you added looks like a hand-made copy of a component the project already has (this note shows once per file and component):\n${mine.slice(0, 8).map((i) => `- ${i.file}:${i.line}: class "${i.token}" next to <${i.component}> (${i.declaredIn}), which this file does not use`).join('\n')}\n\nUse the component. When it does not cover what is needed, ask the person whether it should grow (a new input or variant), and do not copy it; a component from another repository of the same organization is an issue there (and a decision record here), an outside one a workaround and an issue. If the name only looks alike, say so in your report in one line. Then end with one line about it; do not resend your report or repeat a question.`);
}
