// The Worker's entry: the relay with the vocabulary build.mjs wrote for this deploy.
import raw from './vocab.json' with { type: 'json' };
import { handle } from './worker.mjs';
import { toVocabulary } from '../../scripts/telemetry/telemetry/vocab.mjs';

// The version it was built from goes along, so a report of a newer plugin is told that the relay lags.
const vocab = { ...toVocabulary(raw), version: raw.version || '' };
export default { fetch: (request, env) => handle(request, env, { vocab }) };
