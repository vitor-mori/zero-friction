// Where delivery plans and their evidence live, in the checkout that holds each delivery.
import fs from 'node:fs';
import path from 'node:path';
import { mainCheckoutRoot, checkoutRoot, allCheckouts, samePath } from '../worktree-paths.mjs';

// Plans always live here: the workflow, the agents, the hooks and AGENTS.md name this folder.
export const DELIVERIES = '.zero-friction/deliveries';

// The main checkout of a path inside any of the repository's worktrees, or the path itself (worktree-paths.mjs).
export { mainCheckoutRoot, checkoutRoot };

// The deliveries folder of the checkout the session works in: a linked worktree keeps its own plans, so a plan made
// in an issue's worktree sits on that branch (and goes into git with it when deliveriesInGit is on), and the main
// checkout keeps the plans made there. New plans go here.
export function deliveriesDir(root) {
  return path.join(checkoutRoot(root), DELIVERIES);
}

// The checkout that holds delivery <id>: this one when it has the plan, else the main checkout, else the first linked
// worktree that has it; this one when none does (a new delivery). A block's worktree finds the plan of the checkout
// that started the run, and a plan made in the main checkout before 0.26.0 is still found from a worktree.
export function deliveryHome(root, id) {
  const here = checkoutRoot(root);
  const has = (top) => fs.existsSync(path.join(top, DELIVERIES, id, 'plan.md'));
  if (!id || has(here)) return here;
  for (const top of allCheckouts(here)) if (!samePath(top, here) && has(top)) return top;
  return here;
}

export function deliveryDir(root, id) {
  return path.join(deliveryHome(root, id), DELIVERIES, id);
}

// Evidence lives in the delivery folder (deleted with the plan) unless paths.evidence points elsewhere, in the
// checkout that holds the delivery.
export function evidenceDir(root, config, id) {
  const custom = config.paths?.evidence;
  return custom ? path.join(deliveryHome(root, id), custom, id) : path.join(deliveryDir(root, id), 'evidence');
}

// True when evidence outlives the delivery: paths.evidence is set and is not inside the deliveries folder.
export function evidenceKept(root, config) {
  const custom = config.paths?.evidence;
  if (!custom) return false;
  const rel = path.relative(deliveriesDir(root), path.join(checkoutRoot(root), custom));
  return rel.startsWith('..') || path.isAbsolute(rel);
}
