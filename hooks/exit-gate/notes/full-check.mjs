// Everything committed, commits made since the session (or the branch) started, and commands.fullCheck never passed
// on this tree: the work looks finished, so a report that calls it done, ready or with nothing pending has not run the
// full check (a session once said "nothing pending" and pushed without it). Once per tree and session, for the
// session itself. A pass carried over (only paths no check reads changed since) counts, and so does a session whose
// commits touch only such paths.
import path from 'node:path';
import { bumpCounter } from '../../../scripts/lib/hookio.mjs';
import { DELIVERIES, PLUGIN_ROOT as PLUGIN } from '../../../scripts/lib/config.mjs';
import { tryGit, zList } from '../../../scripts/lib/run.mjs';
import { carriesOver, readsWholeRepo } from '../../../scripts/lib/unchecked.mjs';
import { listDeliveries } from '../../../scripts/lib/delivery.mjs';
import { fullCheckItems, fullCheckStatus, startPassed, workingChanges, untrackedFiles, untrackedNote } from '../../../scripts/checks/full-check.mjs';
import { GO_ON } from '../closing.mjs';
import { loadConfig } from '../../../scripts/lib/config.mjs';
import { pushVerification } from '../../../scripts/delivery/push.mjs';

export function fullCheckNote({ agentId, root, config, gateBase, key, stop }) {
  if (agentId || !fullCheckItems(config).length) return;
  // The same changes full-check.mjs counts (workingChanges): tracked ones mean work under way, so no note; untracked
  // files alone keep the pass from being recorded too, so the note names them.
  const changes = workingChanges(root);
  if (changes === null || changes.some((l) => !l.startsWith('??'))) return;
  const untracked = untrackedNote(untrackedFiles(changes));
  if (!gateBase || !Number(tryGit(['rev-list', '--count', `${gateBase}..HEAD`], root) || 0)) return;
  // An open delivery here is named by readyCheck, which lists the full check too.
  try { if (listDeliveries(path.join(root, DELIVERIES)).length) return; } catch {}
  // Commits of this session that touch only paths no check reads (agent tooling) owe no full check, when the session
  // started from a commit that stands for a pass (startPassed) and no item reads the whole repository (a formatter
  // reads .claude/settings.json too).
  const mine = zList(tryGit(['diff', '-z', '--name-only', gateBase, 'HEAD'], root));
  const runs = fullCheckItems(config).map((x) => x.run);
  if (mine.length && mine.every((f) => carriesOver(config, f, runs)) && !runs.some(readsWholeRepo) && startPassed(root, config, gateBase)) return;
  // Only when the push would ask for the full check: with a PR pipeline and a change the affected checks cover, the
  // exit gate's own checks are what the push needs.
  try { if (!pushVerification(root, config, loadConfig(root).layers).full) return; } catch {}
  let s;
  try { s = fullCheckStatus(root, config); } catch { return; }
  // Once per session and branch: a test-first commit and its implementation are two trees of the same work.
  if (s.stamped || bumpCounter('full-check-note', `${key}-${s.branch}`) > 1) return;
  stop(`Everything is committed, but the full check (commands.fullCheck) has not passed on this tree (this note shows once per branch and session):\n\n${untracked ? `The ${untracked}; a pass covers them only once they are staged.\n\n` : ''}Before your report says the work is done, ready, pushed or has nothing pending, run \`node "${PLUGIN}/scripts/checks/full-check.mjs"\` and report each item by name: it needs nothing from the person, so run it now rather than listing it as left; only when it cannot run here, the report says why. ${GO_ON}`);
}
