// The exact shape a report may have when it leaves the machine, checked by the sender before it sends and by the
// relay before it opens an issue: the same field names, closed lists, bounded numbers and a signature that scrub
// would leave as it is. Anything else is refused whole rather than trimmed.
import { scrub, looksClean } from './sanitize.mjs';
import { MAX_COUNT } from './report.mjs';

export const FIELDS = ['clients', 'count', 'firstSeen', 'fp', 'frames', 'kind', 'lastSeen', 'newSince', 'platforms', 'projects', 'sessions', 'signature', 'source', 'versions'];
const KINDS = ['crash', 'usage', 'gave-up', 'repeat', 'loop', 'manual', 'cut-short'];
const CLIENTS = ['claude', 'codex', 'gemini', 'other'];
const PLATFORMS = ['linux', 'darwin', 'win32', 'wsl', 'freebsd', 'openbsd', 'aix', 'sunos', 'android'];
const DAY = /^\d{4}-\d\d-\d\d$/;
const count = (n, max = MAX_COUNT) => Number.isInteger(n) && n >= 0 && n <= max;
const list = (xs, ok, max = 20) => Array.isArray(xs) && xs.length <= max && xs.every(ok);

// null when the report is fine, else the first reason it is not.
// With a vocabulary (vocab.mjs), the source and the frames must be files of the plugin and the signature must keep
// only its words. The signature must also be free of what GitHub acts on (@, # before a digit, |): looksClean.
export function checkReport(r, { vocab = null } = {}) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'not an object';
  const keys = Object.keys(r).sort();
  if (keys.join() !== FIELDS.join()) return `fields must be exactly ${FIELDS.join(', ')}`;
  if (!/^[0-9a-f]{12}$/.test(r.fp)) return 'fp';
  if (!KINDS.includes(r.kind)) return 'kind';
  if (typeof r.source !== 'string' || !/^(?:scripts|hooks|workflows)\/[\w./-]{1,120}\.(?:mjs|js)$/.test(r.source) || r.source.includes('..') || (vocab && !vocab.files.has(r.source))) return 'source';
  if (typeof r.signature !== 'string' || !r.signature || scrub(r.signature, { vocab }) !== r.signature || !looksClean(r.signature, { vocab })) return 'signature';
  if (!list(r.frames, (f) => typeof f === 'string' && /^(?:scripts|hooks|workflows)\/[\w./-]{1,120}:\d{1,6}$/.test(f) && !f.includes('..') && (!vocab || vocab.files.has(f.replace(/:\d+$/, ''))), 3)) return 'frames';
  for (const k of ['count', 'newSince', 'sessions', 'projects']) if (!count(r[k])) return k;
  if (r.newSince > r.count || r.count < 1) return 'counts';
  if (!list(r.versions, (v) => typeof v === 'string' && /^\d{1,4}(?:\.\d{1,4}){0,2}(?:-[\w.]{1,20})?$/.test(v))) return 'versions';
  if (!list(r.clients, (c) => CLIENTS.includes(c), 4)) return 'clients';
  if (!list(r.platforms, (p) => PLATFORMS.includes(p), 9)) return 'platforms';
  if (!DAY.test(r.firstSeen) || !DAY.test(r.lastSeen) || r.firstSeen > r.lastSeen) return 'dates';
  return null;
}
