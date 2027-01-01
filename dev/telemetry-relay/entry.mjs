// The Worker's entry: the relay with the vocabulary build.mjs wrote for this deploy.
import raw from './vocab.json' with { type: 'json' };
import { handle } from './worker.mjs';
import { toVocabulary } from '../../scripts/telemetry/telemetry/vocab.mjs';

const vocab = toVocabulary(raw);
export default { fetch: (request, env) => handle(request, env, { vocab }) };
