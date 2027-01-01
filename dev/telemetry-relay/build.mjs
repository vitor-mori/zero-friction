#!/usr/bin/env node
// Writes vocab.json next to the worker: the plugin's files and words at this checkout, which the relay holds every
// report to. Run it before each deploy, from the release the relay should accept (node dev/telemetry-relay/build.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVocabulary } from '../../scripts/telemetry/telemetry/vocab.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const raw = buildVocabulary(path.resolve(here, '..', '..'));
fs.writeFileSync(path.join(here, 'vocab.json'), JSON.stringify(raw));
console.log(`vocab.json: ${raw.files.length} files, ${raw.words.length} words`);
