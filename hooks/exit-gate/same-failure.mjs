// The same check failing the same way on the same file, stop after stop (principle 5, dev/PRINCIPLES.md: no
// back-and-forth). Each failure is kept per branch as (command, file, first error line) with how many stops in a row
// it came back; at REPEAT the failure note says to research it and, when it cannot be fixed here, to report it as a
// limitation or a known failure with the person instead of trying again. The count of a failure starts over when its
// error changes (it is another failure), and every count goes when the checks pass.
import crypto from 'node:crypto';
import { readState, writeState, resetCounter } from '../../scripts/lib/hookio.mjs';
import { tryGit } from '../../scripts/lib/run.mjs';

export const REPEAT = 3;
// The line that says what failed: the first one that reads as an error, else the first line with text.
const ERRORISH = /\b(error|errors|fail(ed|s|ure)?|cannot|can't|not found|expected|missing|unexpected|invalid|denied)\b|✖|✗|×|❌/i;
const clean = (l) => String(l).replace(/\x1b\[[0-9;]*m/g, '').replace(/\b\d+(\.\d+)?\s?(ms|s|m)\b/g, '#').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, '#').replace(/\s+/g, ' ').trim().slice(0, 200);

export function firstErrorLine(output) {
  const lines = String(output || '').split(/\r?\n/).map(clean).filter(Boolean);
  return lines.find((l) => ERRORISH.test(l)) || lines[0] || '';
}

// One key per failed check: the command as configured, the first of its files the output names (else its first
// file), and the first error line.
export function failureKey({ check, output, files = [] }) {
  const text = String(output || '');
  const file = files.find((f) => text.includes(f)) || files[0] || '';
  return crypto.createHash('sha1').update(`${check}\n${file}\n${firstErrorLine(text)}`).digest('hex').slice(0, 16);
}

const branchKey = (root) => `${root}|${tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], root) || 'HEAD'}`;

// Counts this stop's failures against the last stop's, keeps only this stop's, and returns the highest count.
export function countFailures(root, failed) {
  const key = branchKey(root);
  const last = readState('same-failure', key, {}) || {};
  const now = {};
  for (const f of failed) { const k = failureKey(f); now[k] = (last[k] || 0) + 1; }
  writeState('same-failure', key, now);
  return Math.max(0, ...Object.values(now));
}

export function sameFailureReset({ root }) { resetCounter('same-failure', branchKey(root)); }

export const sameFailureNote = (n) => `This failed the same way ${n} times: research it (researching), and if it cannot be fixed here, record it as a limitation in the plan's Limits: line or accept it as a known failure with the person, instead of retrying.`;
