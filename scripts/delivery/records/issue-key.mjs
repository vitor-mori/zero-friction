// The issue key of the current work: the branch name, else the branch it started from (ACME-100 for a worktree made
// from it), matched against tracker.issuePattern (or KEY-123).
import { currentBranch, resolveStart } from '../../lib/branch-start.mjs';

export function issueKeyOf(root, config) {
  let rx = /\b[A-Z][A-Z0-9]+-\d+\b/;
  try { if (config?.tracker?.issuePattern) rx = new RegExp(config.tracker.issuePattern); } catch {}
  for (const name of [currentBranch(root), resolveStart(root)?.ref]) { const m = name && String(name).match(rx); if (m) return m[0]; }
  return '';
}
