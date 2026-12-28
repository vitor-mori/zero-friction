// Brings a loaded config to the current shape, so older fields keep working.
import { DELIVERIES } from './deliveries.mjs';

// fullCheck is a list of named commands; older configs have one string.
export function checkList(v) {
  if (!v) return [];
  if (typeof v === 'string') return [{ name: 'full', run: v }];
  if (!Array.isArray(v)) return [];
  return v.filter(Boolean).map((x, i) => (typeof x === 'string' ? { name: `check-${i + 1}`, run: x } : { name: x.name || `check-${i + 1}`, run: x.run || x.command || '' })).filter((x) => x.run);
}

const cleanPath = (p) => String(p || '.').replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '') || '.';

// Brings older configs to the current shape: projectType → projects, fullCheck string → list,
// designSystem.source/tokensFile → designSystem.sources. The result keeps every field the project set.
export function normalizeConfig(input) {
  const config = structuredClone(input);
  config.commands ||= {};
  config.commands.fullCheck = checkList(config.commands.fullCheck);
  if (!Array.isArray(config.projects) || !config.projects.length) {
    config.projects = [{ name: 'root', path: '.', type: config.projectType || 'app' }];
  }
  config.projects = config.projects.map((p, i) => {
    const out = { ...p, name: p.name || (cleanPath(p.path) === '.' ? 'root' : cleanPath(p.path).split('/').pop()) || `project-${i + 1}`, path: cleanPath(p.path), type: p.type || 'app' };
    if (out.commands?.fullCheck !== undefined) out.commands = { ...out.commands, fullCheck: checkList(out.commands.fullCheck) };
    return out;
  });
  const ds = (config.designSystem ||= {});
  if (!Array.isArray(ds.sources)) {
    ds.sources = [];
    if (ds.source && ds.source !== 'none') ds.sources.push({ kind: ds.source, role: 'design-reference', ...(ds.tokensFile ? { file: ds.tokensFile } : {}) });
    else if (ds.tokensFile) ds.sources.push({ kind: 'tokens', role: 'design-reference', file: ds.tokensFile });
  }
  ds.sources = ds.sources.map((s) => ({ role: 'design-reference', ...s }));
  config.orchestration = normalizeOrchestration(config.orchestration);
  if (!Array.isArray(config.generators)) config.generators = [];
  config.generators = config.generators.filter((g) => g && g.name && g.command).map((g) => ({ ...g, creates: [].concat(g.creates || []) }));
  if (!config.tagRules || typeof config.tagRules !== 'object') config.tagRules = {};
  config.paths = { ...(config.paths || {}), deliveries: DELIVERIES };
  return config;
}

// orchestration.mode: auto (the plan decides by independent blocks and budget), workflow (always) or main (never).
// Older configs only have workflowMinBlocks/workflowMinRequests; they become auto with the same block threshold.
export function normalizeOrchestration(o = {}) {
  const out = { mode: 'auto', minIndependentBlocks: 2, maxParallel: 4, tokenBudget: 1500000, ...o };
  if (o.minIndependentBlocks === undefined && Number.isFinite(o.workflowMinBlocks)) out.minIndependentBlocks = o.workflowMinBlocks;
  if (!['auto', 'workflow', 'main'].includes(out.mode)) out.mode = 'auto';
  delete out.workflowMinBlocks; delete out.workflowMinRequests;
  return out;
}
