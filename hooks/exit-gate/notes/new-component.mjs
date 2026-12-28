// A component the change declares for the first time: once per component and session, with the project's other
// components, so it is kept only after comparing (a new "observation" component once duplicated the library's card).
import { readState, writeState } from '../../../scripts/lib/hookio.mjs';
import { newComponents } from '../../../scripts/checks/reinvented.mjs';

export function newComponentCheck({ root, config, gateBase, files, key, stop }) {
  let r;
  try { r = newComponents(root, config, { base: gateBase }); } catch { return; }
  // Counted only for the components the note shows, so a fifth one is named on the next stop.
  const mine = r.items.filter((i) => files.includes(i.file) && readState('new-component-shown', `${key}-${i.component}`, 0) === 0).slice(0, 4);
  if (!mine.length) return;
  for (const i of mine) writeState('new-component-shown', `${key}-${i.component}`, 1);
  stop(`The change adds a component (this note shows once per component):\n${mine.slice(0, 4).map((i) => `- <${i.component}> in ${i.file}`).join('\n')}\n\nBefore keeping it, compare it with the components the project already has${mine[0].compare.length ? ` (${mine[0].compare.slice(0, 40).join(', ')}${mine[0].compare.length > 40 ? ', …' : ''})` : ''}: when one covers the need with its inputs, variants or content (a card for a framed block of text), use it and remove the new one; when one almost covers it, ask the person whether it should grow (composing-screens, "Compose from what exists"). Keep the new component only when none fits, and say in your report in one line which one you compared and why it does not fit. Then end with one line about it; do not resend your report or repeat a question.`);
}
