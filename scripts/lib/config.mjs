// Finds the project root and loads .zero-friction/config.json merged over the template defaults. The code lives in
// config/, one module per concern; this file is the one import path the scripts and hooks use.
export { PLUGIN_ROOT, gitRoot, findProjectRoot } from './config/root.mjs';
export { deepMerge, defaultConfig, PROJECT_ONLY, USER_ALLOWED, PROJECT_ONLY_SUBKEYS, LAYERS, userMaySet, userIgnoredKeys, userConfigDir, userConfigFile, projectConfigFile, userLayer, hasKey, originOf, layerValue, trustedCredentialHost } from './config/layers.mjs';
export { loadConfig, loadConfigFromRef } from './config/load.mjs';
export { checkList, normalizeConfig, normalizeOrchestration } from './config/normalize.mjs';
export { tokensFileOf, projectFor, effectiveProject, allStackSkills } from './config/project.mjs';
export { generatorsFor, generatorCreating } from './config/generators.mjs';
export { specTargets, specsFor } from './config/spec-targets.mjs';
export { skillFiles, configFor, gatesFor } from './config/config-for.mjs';
export { DELIVERIES, mainCheckoutRoot, checkoutRoot, deliveriesDir, deliveryHome, deliveryDir, evidenceDir, evidenceKept } from './config/deliveries.mjs';
