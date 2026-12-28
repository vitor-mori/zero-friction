// protectMainCheckout: the implementer writes only inside its worktree, never in the main checkout.
import { deny } from '../../scripts/lib/hookio.mjs';
import { loadConfig } from '../../scripts/lib/config.mjs';

export function mainCheckoutRule(cwd, agent) {
  if (agent !== 'implementer') return;
  let protect = false;
  try { protect = !!loadConfig(cwd).config.protectMainCheckout; } catch {}
  if (protect) deny('The implementer writes only inside its worktree (protectMainCheckout is on). Run it with worktree isolation.');
}
