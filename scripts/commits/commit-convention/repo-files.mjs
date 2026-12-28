// Reading the repository's own files by their path from its root, for detection: a missing or unreadable file is null.
import fs from 'node:fs';
import path from 'node:path';
import { readJsonOr } from '../../lib/files.mjs';

export const read = (root, rel) => { try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch { return null; } };
export const json = (root, rel) => readJsonOr(path.join(root, rel));
export const exists = (root, rel) => fs.existsSync(path.join(root, rel));
export const firstOf = (root, list) => list.find((f) => exists(root, f)) || null;
