// The `addons` settings, each add-on's defaults filled in.
export const DEFAULTS = { rtk: { enabled: false, mode: 'auto' }, codegraph: { enabled: true, promptHook: false, telemetry: false }, ffmpeg: { enabled: 'auto' }, mcp: { enabled: true }, plugins: { enabled: true, skip: [] }, cloud: { install: [] } };
export const addonsConfig = (config) => {
  const a = config.addons || {};
  return Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, { ...v, ...(a[k] || {}) }]));
};
