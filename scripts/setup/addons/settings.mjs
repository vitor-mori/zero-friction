// The `addons` settings, each add-on's defaults filled in. codegraph is a third-party installer: setup installs it only
// with addons.codegraph.enabled true (the person's yes in the briefing). Unset, nothing is installed, but an index a
// project already has (.codegraph/, from an earlier setup) is still used by worktrees and the AGENTS.md block; false
// turns that off too.
export const DEFAULTS = { rtk: { enabled: false, mode: 'auto' }, codegraph: { promptHook: false, telemetry: false }, ffmpeg: { enabled: 'auto' }, mcp: { enabled: true }, plugins: { enabled: true, skip: [] }, cloud: { install: [] } };
export const addonsConfig = (config) => {
  const a = config.addons || {};
  return Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, { ...v, ...(a[k] || {}) }]));
};
