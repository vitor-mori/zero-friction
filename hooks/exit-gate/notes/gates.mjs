// A step a decision record or spec requires for these paths (config gates), named before anything is committed or
// pushed: once per gate and session, for the session itself; push.mjs then holds the push until it is done.
import { bumpCounter } from '../../../scripts/lib/hookio.mjs';
import { PLUGIN_ROOT as PLUGIN } from '../../../scripts/lib/config.mjs';
import { reachedGates, describeGate } from '../../../scripts/checks/gates.mjs';

export function gatesCheck({ agentId, root, config, gateBase, key, stop }) {
  if (agentId) return;
  let open = [];
  try { open = reachedGates(root, config, { base: gateBase }).filter((g) => !g.done && bumpCounter('gate-step', `${key}-${g.name}`) === 1); } catch { return; }
  if (!open.length) return;
  stop(`This change reaches a step the project requires (this note shows once):\n${open.map((g) => `- ${describeGate(g)}`).join('\n')}\n\nDo the step, or ask the person before you commit or push; record it with \`node "${PLUGIN}/scripts/checks/gates.mjs" done <name> --by "<who agreed>"\` only after their yes. End with one line about it; do not resend your report.`);
}
