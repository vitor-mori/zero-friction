#!/usr/bin/env node
// Writes vocab.json next to the worker: the plugin's files and words the relay holds every report to. A client runs
// the release it has installed, not the one the relay was built from, so the vocabulary is the union over the last
// releases in git history (commits whose subject starts with the version, as the release commits do) and this
// checkout: a report from an older client names files and words of its own release and still passes. It also records
// the version it was built from, so the relay can tell a newer client that it is the relay that lags.
//   node dev/telemetry-relay/build.mjs [--releases <n>]   (default 30; 0 reads this checkout only)
// In a shallow clone only the releases the clone has are read, and it says so.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildVocabulary, stringLiterals, wordsOfLiteral, SOURCE_DIRS } from '../../scripts/telemetry/telemetry/vocab.mjs';

export const DEFAULT_RELEASES = 30;
const CODE = /\.(mjs|js|cjs)$/;
const RELEASE = /^v?(\d+\.\d+\.\d+)\b/;

const git = (root, args, input) => execFileSync('git', args, { cwd: root, input, maxBuffer: 256 * 1024 * 1024, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'ignore'] });

// The same files buildVocabulary walks: code under the source folders, no node_modules and no dot folders.
const counted = (p) => CODE.test(p) && !p.split('/').some((s) => s === 'node_modules' || s.startsWith('.'));

export function pluginVersionAt(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8')).version || '0'; } catch { return '0'; }
}

// The last `n` release commits: [{ sha, version }], newest first.
export function releaseCommits(root, n = DEFAULT_RELEASES) {
  if (!n) return [];
  let out = '';
  try { out = git(root, ['log', '--format=%H%x09%s', 'HEAD']).toString('utf8'); } catch { return []; }
  const seen = new Set();
  const commits = [];
  for (const line of out.split('\n')) {
    const [sha, subject = ''] = line.split('\t');
    const m = RELEASE.exec(subject);
    if (!sha || !m || seen.has(m[1])) continue;
    seen.add(m[1]);
    commits.push({ sha, version: m[1] });
    if (commits.length >= n) break;
  }
  return commits;
}

// Reads every blob once through one `git cat-file --batch`.
function readBlobs(root, shas) {
  const texts = new Map();
  if (!shas.length) return texts;
  const buf = git(root, ['cat-file', '--batch'], `${shas.join('\n')}\n`);
  let i = 0;
  while (i < buf.length) {
    const nl = buf.indexOf(10, i);
    if (nl < 0) break;
    const [sha, type, size] = buf.subarray(i, nl).toString('utf8').split(' ');
    if (type === 'missing' || !size) { i = nl + 1; continue; }
    const n = Number(size);
    texts.set(sha, buf.subarray(nl + 1, nl + 1 + n).toString('utf8'));
    i = nl + 1 + n + 1;
  }
  return texts;
}

export function buildHistoryVocabulary(root, { releases = DEFAULT_RELEASES } = {}) {
  const now = buildVocabulary(root);
  const files = new Set(now.files);
  const words = new Set(now.words);
  const compounds = new Set(now.compounds);
  const commits = releaseCommits(root, releases);
  const blobs = new Set();
  for (const c of commits) {
    let tree = '';
    try { tree = git(root, ['ls-tree', '-r', c.sha, '--', ...SOURCE_DIRS]).toString('utf8'); } catch { continue; }
    for (const line of tree.split('\n')) {
      const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line);
      if (!m || !counted(m[2])) continue;
      files.add(m[2]);
      blobs.add(m[1]);
    }
  }
  for (const text of readBlobs(root, [...blobs]).values()) for (const lit of stringLiterals(text)) wordsOfLiteral(lit, words, compounds);
  let shallow = false;
  try { shallow = git(root, ['rev-parse', '--is-shallow-repository']).toString('utf8').trim() === 'true'; } catch {}
  return {
    version: pluginVersionAt(root),
    releases: commits.map((c) => c.version),
    shallow,
    words: [...words].sort(), compounds: [...compounds].sort(), files: [...files].sort(),
  };
}

const here = path.dirname(fileURLToPath(import.meta.url));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--releases');
  const releases = i > 0 ? Number(process.argv[i + 1]) : DEFAULT_RELEASES;
  if (!Number.isInteger(releases) || releases < 0) { console.error('--releases takes a whole number (0 reads this checkout only).'); process.exit(2); }
  const raw = buildHistoryVocabulary(path.resolve(here, '..', '..'), { releases });
  fs.writeFileSync(path.join(here, 'vocab.json'), JSON.stringify(raw));
  const span = raw.releases.length ? `, releases ${raw.releases.at(-1)} to ${raw.releases[0]}` : '';
  console.log(`vocab.json: built from ${raw.version}${span}: ${raw.files.length} files, ${raw.words.length} words${raw.shallow ? ' (shallow clone: only the releases it has)' : ''}`);
}
