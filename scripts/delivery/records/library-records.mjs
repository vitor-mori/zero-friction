// The records a published library's change owes: the changelog the project uses, the consumers' migration buffer,
// its usage skills, Java visibility and the release summary.
import fs from 'node:fs';
import path from 'node:path';
import { evidenceSettings, visualFiles } from '../../lib/evidence.mjs';
import { norm, walk, rel, TEST } from './files.mjs';
import { javaVisibility } from './java-visibility.mjs';

export const isLibrary = (p) => p?.type === 'library' || (p?.tags || []).some((t) => /npm|publish/i.test(t));

export function libraryRecords(ctx, name, g) {
  const { root, config, files, inDiff, commits, buffers } = ctx;
  const p = g.project;
  if (!isLibrary(p)) return;
  const manifest = norm(p.path ? `${p.path}/package.json` : 'package.json');
  const entry = g.files.filter((f) => f === manifest || /(^|\/)(index|public-api|public_api)\.ts$/.test(f) || /ng-package\.json$/.test(f) || /(^|\/)project\.json$/.test(f));
  const source = commits?.source || 'none';
  if (source === 'commits') ctx.push({ kind: 'changelog', project: name, file: '(commit message)', status: 'present', why: `${commits.tool || 'the release tool'} builds the changelog from commits: the commit's change lines carry it (writing-commit-messages)` });
  else if (source === 'files') {
    const has = files.some((f) => /^\.changeset\/.+\.md$|^\.nx\/version-plans\/.+\.md$/.test(f));
    ctx.push({ kind: 'changelog', project: name, file: commits.tool === 'nx-version-plans' ? '.nx/version-plans/*.md' : '.changeset/*.md', status: has ? 'present' : 'missing', why: has ? 'change file added' : 'the project keeps one change file per user-facing change (writing-changelogs)' });
  }
  const buf = buffers.filter((b) => b.buffer || b.unreleased).map((b) => norm(b.file)).filter((f) => f === norm(`${p.path}/CHANGES.md`) || f === norm(`${p.path}/CHANGELOG.md`) || !f.includes('/'));
  for (const b of [...new Set(buf)]) ctx.push({ kind: 'migration buffer', project: name, file: b, status: inDiff.has(b) ? 'present' : (entry.length ? 'missing' : 'check'),
    why: inDiff.has(b) ? 'entry added' : entry.length ? `public entry, manifest or build of ${name} changed (${entry.slice(0, 3).join(', ')}): an entry when consumers see a difference, or one line in the report saying why not` : 'an entry only when consumers have to do something differently' });
  const usage = p.path ? walk(path.join(root, p.path, 'skills'), (q) => path.basename(q) === 'SKILL.md').map((q) => rel(root, q)) : [];
  for (const u of usage) ctx.push({ kind: 'usage skill', project: name, file: u, status: inDiff.has(u) ? 'present' : (entry.length ? 'check' : 'check'), why: inDiff.has(u) ? 'updated' : 'consumers\' agents read it: a change only when the way to use the package changes (authoring-skills)' });
  javaVisibility(ctx, name, g);
  const summary = [p.path && `${p.path}/RELEASE-SUMMARY.md`, 'RELEASE-SUMMARY.md'].filter(Boolean).find((f) => fs.existsSync(path.join(root, f)));
  const seen = visualFiles(g.files, evidenceSettings(config)).filter((f) => !TEST.test(f));
  if (summary) ctx.push({ kind: 'release summary', project: name, file: summary, status: inDiff.has(summary) ? 'present' : seen.length ? 'check' : 'later',
    why: inDiff.has(summary) ? 'updated' : seen.length ? `people will see a change (${seen.slice(0, 3).join(', ')}${seen.length > 3 ? ', …' : ''}): the summary says what looks or behaves differently, in words for people, unless the change is invisible to consumers (writing-changelogs)` : 'follows each consumer-facing entry of the migration buffer, and is finished at release (writing-changelogs)' });
}
