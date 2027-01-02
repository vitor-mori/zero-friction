#!/usr/bin/env node
// The records a change owes, and whether the change brings them: the subject spec's History (zero-friction's format,
// and the spec formats the project already keeps, such as OpenSpec or Spec Kit), a decision record for a tool or
// workspace decision, the changelog the project uses, the consumers' migration buffer (CHANGES.md), a library's usage
// skill, stack skills that name a changed file, and for a decision record in the change, the specs and skills that
// link it or cite its terms and the links it and its specs owe each other (records/decision-links.mjs). Read-only. Each kind of record has its producer in records/; this
// command joins them.
//
// It finds the candidates; it does not decide. Each item is `present` (the change touches it), `missing` (a record
// the change most likely owes: add it, or say in the report why it is not needed), `check` (look at it: it may need a
// line) or `later` (written at release, not in the delivery). The reviewer's public API and docs lens and the pre-PR
// checks read it.
//
// Usage: records.mjs [--base <ref>] [--json]
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, configFor } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { changedFiles } from '../lib/run.mjs';
import { ownBase } from '../lib/branch-start.mjs';
import { isUnchecked } from '../lib/unchecked.mjs';
import { detectDocs } from '../docs/detect-docs.mjs';
import { resolve as resolveCommits, detectBuffer } from '../commits/commit-convention.mjs';
import { norm, walk, rel, RECORD, TEST } from './records/files.mjs';
import { issueKeyOf } from './records/issue-key.mjs';
import { bufferSummaries } from './records/release-summary.mjs';
import { subjectSpecs, specHistory, repeatedHistory } from './records/spec-history.mjs';
import { specCoverage } from './records/spec-coverage.mjs';
import { otherFormats } from './records/spec-formats.mjs';
import { libraryRecords } from './records/library-records.mjs';
import { decisionRecord } from './records/decision-record.mjs';
import { decisionLinks } from './records/decision-links.mjs';
import { staleSkills } from './records/stack-skills.mjs';

export { linesAdded as added, linesRemoved as removed } from '../lib/diff/lines.mjs';
export { publicJava } from './records/java-visibility.mjs';
export { addedEntries, summaryCovers, summaryGaps } from './records/release-summary.mjs';
export { historyRowsAdded } from './records/spec-history.mjs';
export { addedProps } from './records/spec-coverage.mjs';
export { issueKeyOf };

// `only` (a set of paths) keeps the files one delivery answers for (ready.mjs deliveryFiles), not the whole branch.
export function records(root, config, { base, only } = {}) {
  const start = base || ownBase(root, config);
  const branch = changedFiles(root, null, start || undefined).map(norm).filter((f) => !f.startsWith('.zero-friction/') && f !== '.zf-slot');
  const files = only ? branch.filter((f) => only.has(f)) : branch;
  // Agent tooling and plugin state (lib/unchecked.mjs: .claude/, .codex/, .gemini/, AGENTS.md...) count as docs: they
  // owe no spec, changelog or decision record of the code.
  // What the change brings is read from the whole branch: `only` narrows the files that owe records, not the records
  // that answer them. A delivery whose Files: lines name only code once read every spec History row the branch added
  // as missing, three stops in a row.
  const inDiff = new Set(branch);
  const specsDir = norm(config.paths?.specs || 'docs/specs');
  const decisions = norm(config.paths?.decisions || 'docs/adr');
  const isDoc = (f) => f.startsWith(`${specsDir}/`) || f.startsWith(`${decisions}/`) || RECORD.test(f) || /\.md$/i.test(f) && /(^|\/)(docs|openspec|specs|\.scratch|\.specify)\//.test(f) || isUnchecked(config, f);
  const code = files.filter((f) => !isDoc(f) && !TEST.test(f));
  const items = [];
  const push = (it) => { if (!items.some((x) => x.kind === it.kind && x.file === it.file && x.project === it.project)) items.push(it); };

  // Per project the code touches.
  const byProject = new Map();
  for (const f of code) {
    const c = configFor(config, f, matches, root);
    const name = c.project?.name || '(workspace)';
    if (!byProject.has(name)) byProject.set(name, { project: c.project, files: [], specs: new Set(), specsOf: new Map() });
    const g = byProject.get(name);
    g.files.push(f);
    g.specsOf.set(f, (c.specs || []).map((s) => s.spec));
    for (const s of c.specs || []) g.specs.add(s.spec);
  }
  let commits = null;
  try { commits = resolveCommits(root, config); } catch {}
  const ctx = {
    root, config, start, files, inDiff, code, specsDir, decisions, push, commits,
    key: issueKeyOf(root, config),
    historyBySpec: new Map(),
    allSpecs: walk(path.join(root, specsDir), (p) => path.basename(p) === 'spec.md').map((p) => rel(root, p)),
    formats: (() => { try { return detectDocs(root).formats.filter((x) => x.format !== 'zero-friction'); } catch { return []; } })(),
    buffers: (() => { try { return detectBuffer(root, config); } catch { return []; } })(),
  };

  bufferSummaries(ctx);
  for (const [name, g] of byProject) {
    const { names, specs, covers } = subjectSpecs(ctx, g);
    specHistory(ctx, name, g, specs, covers);
    specCoverage(ctx, name, g, specs);
    otherFormats(ctx, name, g, names);
    libraryRecords(ctx, name, g);
  }
  repeatedHistory(ctx);
  decisionRecord(ctx);
  decisionLinks(ctx);
  staleSkills(ctx);
  return { base: start, files: files.length, items };
}

export function describe(r) {
  if (!r.items.length) return 'No records owed by this change.';
  const order = { missing: 0, check: 1, present: 2, later: 3 };
  return [...r.items].sort((a, b) => order[a.status] - order[b.status]).map((i) => `${i.status.padEnd(7)} ${i.kind}: ${i.file}${i.project && i.project !== '(workspace)' ? ` [${i.project}]` : ''} — ${i.why}`).join('\n');
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  const r = records(root, config, { base: flags.base });
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else console.log(describe(r));
}
