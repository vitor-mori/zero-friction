// The records a change owes (records.mjs), once the checks pass, for the session itself: a session that went
// straight to the code (a tuning-pipelines change to nx.json and the pipeline, with no plan or review) still hears
// what the change owes. Each missing record stops the turn once per session. A session that did no work here (it
// wrote nothing and HEAD did not move) owes none: what was already uncommitted when it started is not its change.
import crypto from 'node:crypto';
import { bumpCounter } from '../../../scripts/lib/hookio.mjs';
import { records } from '../../../scripts/delivery/records.mjs';
import { GO_ON } from '../closing.mjs';
import { ownWork } from './ready.mjs';

export function recordsCheck({ input = {}, agentId, root, config, gateBase, key, stop }) {
  if (agentId) return;
  if (!ownWork(input, root)) return;
  let r;
  try { r = records(root, config, { base: gateBase }); } catch { return; }
  const missing = r.items.filter((i) => i.status === 'missing' && bumpCounter('records', `${key}-${crypto.createHash('sha1').update(`${i.kind}|${i.file}|${i.project}`).digest('hex').slice(0, 12)}`) === 1);
  if (!missing.length) return;
  const lines = missing.slice(0, 8).map((i) => `- ${i.kind}: ${i.file}${i.project && i.project !== '(workspace)' ? ` [${i.project}]` : ''}: ${i.why}`);
  if (missing.length > 8) lines.push(`- and ${missing.length - 8} more (records.mjs lists them)`);
  stop(`This change owes records it does not have yet (this note shows once and does not block again):\n${lines.join('\n')}\n\nWrite each one now (writing-specs, recording-decisions, writing-changelogs, authoring-skills), or say in your report, in one line each, why this change does not need it. A decision record nobody asked for waits for the person's yes. ${GO_ON}`);
}
