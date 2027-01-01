// The checks failed: block the stop with the errors, up to maxGateAttempts per session, then let it through with a
// warning.
import { bumpCounter, resetCounter } from '../../scripts/lib/hookio.mjs';
import { configFor, PLUGIN_ROOT as PLUGIN } from '../../scripts/lib/config.mjs';
import { matches } from '../../scripts/lib/glob.mjs';
import { countFailures, sameFailureNote, REPEAT } from './same-failure.mjs';
import { record } from '../../scripts/telemetry/telemetry/record.mjs';
import { trackGateBlock } from '../../scripts/telemetry/telemetry/flow.mjs';

export function failedStop({ root, config, key, files, stop, input = {} }, { failures, lapsed, failed = [] }) {
  const attempt = bumpCounter('gate', key);
  const max = config.maxGateAttempts ?? 3;
  // The same check, file and first error line, stop after stop on this branch (exit-gate/same-failure.mjs).
  let repeated = 0;
  try { repeated = countFailures(root, failed); } catch {}
  const same = repeated >= REPEAT ? `\n\n${sameFailureNote(repeated)}` : '';
  if (attempt > max) {
    resetCounter('gate', key);
    record({ kind: 'gave-up', source: 'hooks/exit-gate.mjs', signature: `exit checks still failing after ${max} attempts${same ? ', same failure each time' : ''}` }, { cwd: root, session: key });
    process.stderr.write(`zero-friction: checks still failing after ${max} attempts; stopping anyway. Say so in your report.${same ? ` ${sameFailureNote(repeated)}` : ''}\n`);
    process.exit(0);
  }
  // The opt-in report counts the blocks of this gate and the same failure coming back (flow.mjs).
  trackGateBlock({ key, repeated, sameAt: REPEAT, cwd: root, session: input.session_id, client: input.client });
  // A failure outside what the change touches (a shared file such as nx.json widened what the check reaches, or this
  // checkout lacks a build output the main one has) is not a reason to edit another project: two sessions once removed
  // a tool's tsconfig reference to pass this gate. Name the projects the change touches, so the session can tell.
  const touched = [...new Set(files.map((f) => configFor(config, f, matches).project?.name || '(workspace)'))].sort();
  stop(`Checks failed on the files you changed (attempt ${attempt} of ${max}). Fix the cause; do not disable the check.\n\nYour change touches: ${touched.join(', ')}. If a failure is in a project outside that list, find out first whether your change caused it (a shared config file you edited, a dependency) or it fails the same way without your change (\`node "${PLUGIN}/scripts/checks/on-base.mjs" "<command>"\` runs it on the base; that the line also exists there is no proof), for example only in this checkout (a build output or cache the main checkout has). Fix what your change caused. Do not edit a project you were not asked to change only to make the check pass: leave it, say in the report what fails and why, and ask the person; after ${max} attempts the gate lets the turn end. If the person then decides it stays out of this work, record their decision with \`node "${PLUGIN}/scripts/checks/known-failures.mjs" add --reason "<their reason>" --by "<who decided>"\` (only after their yes, never on your own): the gate then accepts exactly those error lines for 14 days and still blocks any new one.${lapsed.length ? `\n\nA known failure accepted earlier has expired: ${[...new Set(lapsed.map((l) => `${l.id} (${l.reason}, until ${l.expires})`))].join('; ')}. Ask the person whether to renew it or fix it.` : ''}${same}\n\n${failures.join('\n\n')}`);
}
