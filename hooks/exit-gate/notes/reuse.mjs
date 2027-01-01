// Repetition is a fact to act on, not a failure: each pair of files stops the turn at most once per session, so a
// new finding does not bring back the ones already shown.
import crypto from 'node:crypto';
import { bumpCounter } from '../../../scripts/lib/hookio.mjs';
import { scan, describe } from '../../../scripts/reuse/reuse-scan.mjs';
import { GO_ON } from '../closing.mjs';
import { gateDeadline } from '../checks.mjs';

// Only copies in lines this session or agent changed: since where the session started (gateBase), in the gate's own
// files. A session once got 29 copies from across the whole branch, other sessions' Java tests among them.
export function reuseCheck({ root, config, key, gateBase, files, stop }) {
  if (!files?.length) return;
  let r;
  try { r = scan(root, config, { since: gateBase, files, deadline: gateDeadline() }); } catch { return; }
  if (!r.hits.length && !r.text) return;
  const pairId = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
  const hits = r.hits.filter((h) => bumpCounter('reuse', `${key}-${pairId([h.file, h.other.file].sort().join('|'))}`) === 1);
  const text = r.text && bumpCounter('reuse', `${key}-${pairId(r.text)}`) === 1 ? r.text : '';
  if (!hits.length && !text) return;
  r = { ...r, hits, text };
  stop(`Repeated code in what you changed (this note shows once and does not block again):\n${describe(r)}\n\nUse what already exists, or extract it when the copies change for the same reason (on the third copy, or the second when the block is long). When they change for different reasons, keep them apart and say so in your report in one line ("Reuse: kept <a> and <b> apart because ..."). ${GO_ON}`);
}
