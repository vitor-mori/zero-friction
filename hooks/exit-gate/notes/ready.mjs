// An open delivery in this checkout that is not ready (delivery/ready.mjs): named once per delivery and session, so
// a report never calls it ready while its plan, review, records or evidence say otherwise.
import path from 'node:path';
import { bumpCounter } from '../../../scripts/lib/hookio.mjs';
import { DELIVERIES, PLUGIN_ROOT as PLUGIN } from '../../../scripts/lib/config.mjs';
import { listDeliveries } from '../../../scripts/lib/delivery.mjs';
import { readiness, describeReadiness } from '../../../scripts/delivery/ready.mjs';

export function readyCheck({ agentId, root, config, key, stop }) {
  if (agentId) return;
  let open = [];
  try { open = listDeliveries(path.join(root, DELIVERIES)); } catch { return; }
  for (const d of open) {
    let r;
    try { r = readiness(root, config, d.id, { dir: d.dir }); } catch { continue; }
    if (r.ready || bumpCounter('ready', `${key}-${d.id}`) > 1) continue;
    stop(`Delivery ${d.id} is not ready yet (this note shows once per delivery):\n${describeReadiness(r).split('\n').slice(1, 12).join('\n')}\n\nIf your report says it is ready (to test, to review, to merge), do these first and run \`node "${PLUGIN}/scripts/delivery/ready.mjs" ${d.id}\` until it exits 0, or report it as not ready with what is still open. Then end with one line about it; do not resend your report or repeat a question.`);
  }
}
