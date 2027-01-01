// A session isolated in a worktree writes only inside it, except in the delivery folders of the repository's
// checkouts and, for the run-delivery fix round, in the delivery's own worktree. A path in no git checkout at all
// (the session's scratchpad in the system's temporary folder, a draft of a commit message) changes no checkout and
// goes through: two sessions on a design-system monorepo were stopped writing a recorder script and a message draft there.
import fs from 'node:fs';
import path from 'node:path';
import { deny, pathKey } from '../../scripts/lib/hookio.mjs';
import { DELIVERIES } from '../../scripts/lib/config.mjs';
import { tryGit } from '../../scripts/lib/run.mjs';
import { linkedWorktreeOf, mainCheckoutRoot, checkoutOf } from '../../scripts/lib/worktree-paths.mjs';

// The worktree a session is isolated in, or null: a linked worktree under .claude/worktrees, or one the plugin set
// up anywhere else (worktree.dir, or another agent's worktree prepared with wt.mjs setup). A worktree made by hand
// and only given ports (adopted) is not isolated.
export function worktreeRoot(p) {
  const m = p.split(path.sep).join('/').match(/^(.*\/\.claude\/worktrees\/[^/]+)/);
  if (m) return m[1].split('/').join(path.sep);
  const top = linkedWorktreeOf(p);
  if (!top) return null;
  try {
    const slot = JSON.parse(fs.readFileSync(path.join(top, '.zf-slot'), 'utf8'));
    return slot.adopted ? null : top;
  } catch { return null; }
}

// True when `top` is a checkout on branch delivery/<id> and the writing session's own checkout `own` holds the open
// plan of <id> (.zero-friction/deliveries/<id>/plan.md): the session that runs that delivery, not any isolated
// session or agent while the plan exists somewhere.
export function openDeliveryWorktree(top, own) {
  const branch = tryGit(['branch', '--show-current'], top) || '';
  const m = branch.match(/^delivery\/([A-Za-z0-9][A-Za-z0-9._-]*)$/);
  if (!m || !own) return false;
  return fs.existsSync(path.join(own, DELIVERIES, m[1], 'plan.md'));
}

// Denies a write outside the session's worktree. True when the session runs in one (the rule applied), false when it
// does not, so the main-checkout rule decides.
// The path as the disk resolves it: the nearest folder that exists, links followed, with the rest of the path. A link
// inside the worktree that points into the main checkout (or a parent folder reached through one) writes there.
export function realPath(p) {
  const rest = [];
  let dir = path.resolve(p);
  for (;;) {
    try { return path.join(fs.realpathSync.native(dir), ...rest.reverse()); } catch {}
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(p);
    rest.push(path.basename(dir));
    dir = parent;
  }
}

export function worktreeRule(cwd, agent, written) {
  const wt0 = worktreeRoot(cwd);
  if (!wt0) return false;
  const wt = realPath(wt0);
  const abs = realPath(written);
  const rel = path.relative(wt, abs);
  // The delivery folders of the repository's checkouts are the shared state channel: the plan lives in the checkout
  // the work happens in (the main checkout or a linked worktree, such as an issue's own), and block agents may write
  // their block file there.
  const mainRoot = mainCheckoutRoot(wt);
  const target = checkoutOf(abs);
  if (!target) return true;
  if (target && pathKey(target.main) === pathKey(mainRoot)) {
    const shared = path.relative(path.join(target.top, '.zero-friction', 'deliveries'), abs);
    if (!shared.startsWith('..') && !path.isAbsolute(shared)) return true;
    // The run-delivery fix round works in the delivery worktree (branch delivery/<id>) from a session that may run
    // in another worktree of the same repository: allowed when that delivery's plan is in the session's own
    // checkout, never for a block implementer (it writes only in its own worktree).
    if (agent !== 'implementer' && openDeliveryWorktree(target.top, wt)) return true;
  }
  if (rel.startsWith('..') || path.isAbsolute(rel)) deny(`This session works in the worktree ${wt}. Writing to ${abs} would change another checkout; write inside the worktree.`);
  return true;
}
