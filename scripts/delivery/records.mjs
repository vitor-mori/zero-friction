#!/usr/bin/env node
// The records a change owes, and whether the change brings them: the subject spec's History (zero-friction's format,
// and the spec formats the project already keeps, such as OpenSpec or Spec Kit), a decision record for a tool or
// workspace decision, the changelog the project uses, the consumers' migration buffer (CHANGES.md), a library's usage
// skill, and stack skills that name a changed file. Read-only.
//
// It finds the candidates; it does not decide. Each item is `present` (the change touches it), `missing` (a record
// the change most likely owes: add it, or say in the report why it is not needed), `check` (look at it: it may need a
// line) or `later` (written at release, not in the delivery). The reviewer's public API and docs lens and the pre-PR
// checks read it.
//
// Usage: records.mjs [--base <ref>] [--json]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, configFor } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { changedFiles, tryGit } from '../lib/run.mjs';
import { ownBase, currentBranch, resolveStart } from '../lib/branch-start.mjs';
import { evidenceSettings, visualFiles } from '../lib/evidence.mjs';
import { detectDocs } from '../docs/detect-docs.mjs';
import { resolve as resolveCommits, detectBuffer } from '../commits/commit-convention.mjs';

const norm = (p) => String(p).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
const RECORD = /(^|\/)(CHANGELOG|CHANGES|RELEASE-SUMMARY)\.md$/i;
const TEST = /\.(spec|test|stories)\.[cm]?[jt]sx?$|(^|\/)(__tests__|e2e)\//;
const WORKSPACE = /^(nx\.json|package\.json|pnpm-workspace\.yaml|tsconfig(\.[\w-]+)?\.json|angular\.json|\.github\/workflows\/.+|bitbucket-pipelines\.yml|\.gitlab-ci\.yml|azure-pipelines\.yml|Jenkinsfile|turbo\.json|lerna\.json)$/;

function walk(dir, pick, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['node_modules', '.git', '_retired'].includes(e.name)) walk(p, pick, out); }
    else if (pick(p)) out.push(p);
  }
  return out;
}
const rel = (root, p) => norm(path.relative(root, p));

// Lines the change added to a file, from its own start (HEAD when there is no base: what is not committed yet).
export function added(root, start, file) {
  const d = tryGit(['diff', '--unified=0', start || 'HEAD', '--', file], root) || '';
  return d.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1));
}
export function removed(root, start, file) {
  const d = tryGit(['diff', '--unified=0', start || 'HEAD', '--', file], root) || '';
  return d.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---')).map((l) => l.slice(1));
}

// What a tool or workspace decision is about: executors, builders and dependencies the change adds or removes.
function decisionTerms(root, start, files) {
  const terms = new Set();
  for (const f of files) {
    if (!/(^|\/)(project|angular|workspace)\.json$|(^|\/)package\.json$|^nx\.json$/.test(f)) continue;
    for (const l of [...added(root, start, f), ...removed(root, start, f)]) {
      const ex = /"(executor|builder)"\s*:\s*"([^"]+)"/.exec(l);
      if (ex) terms.add(ex[2]);
      const dep = /^\s*"(@?[\w.-]+(?:\/[\w.-]+)?)"\s*:\s*"[\^~]?\d/.exec(l);
      if (dep && f === 'package.json') terms.add(dep[1]);
    }
  }
  return [...terms];
}

// Public Java types and methods the diff adds and did not have before: [{ file, name }]. A declaration counts as new
// when no removed line of the change declared the same name as public.
const JAVA_PUBLIC = /^\s*public\s+(?:(?:static|final|abstract|sealed|non-sealed|default|synchronized)\s+)*(?:(class|interface|record|enum)\s+(\w+)|[\w<>?,.\[\]\s]+?\s+(\w+)\s*\()/;
export function publicJava(root, start, files) {
  if (!files.length) return [];
  // The whole folder of the changed files, so a file moved away still shows its removed lines.
  const dirs = [...new Set(files.map((f) => f.split('/').slice(0, -1).join('/') || '.'))];
  const scope = [...new Set(dirs.map((d) => d.split('/').slice(0, Math.max(1, d.split('/').length - 2)).join('/')))];
  const diff = tryGit(['diff', '-U0', '--no-renames', start || 'HEAD', '--', ...scope.map((d) => `${d}/*.java`)], root) || '';
  const others = new Set((tryGit(['ls-files', '--others', '--exclude-standard', '--', ...files], root) || '').split('\n').filter(Boolean));
  const untracked = files.filter((f) => others.has(f));
  const added = [];
  const removed = new Set();
  let file = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) { file = line.startsWith('+++ b/') ? line.slice(6).replace(/\t$/, '') : ''; continue; }
    const m = (line.startsWith('+') || line.startsWith('-')) && !line.startsWith('+++') && !line.startsWith('---') ? line.slice(1).match(JAVA_PUBLIC) : null;
    if (!m) continue;
    const name = m[2] || m[3];
    if (line.startsWith('-')) removed.add(name); else if (file) added.push({ file, name });
  }
  for (const f of untracked) for (const l of fs.readFileSync(path.join(root, f), 'utf8').split('\n')) { const m = l.match(JAVA_PUBLIC); if (m) added.push({ file: f, name: m[2] || m[3] }); }
  return added.filter((a) => !removed.has(a.name));
}

// The consumer-facing entries a change adds to a migration buffer (CHANGES.md) that the release summary next to it
// does not mention yet. An entry marked internal (`<!-- internal -->`, `(internal)` or `[internal]`) needs no summary
// line. An entry counts as covered when the summary names one of its code names (`NavService`, `time-picker`) or two
// of its longer words. Six entries once reached CHANGES.md and never the summary.
const INTERNAL = /<!--\s*internal\s*-->|\(internal\)|\[internal\]/i;
export function addedEntries(root, start, file) {
  const others = new Set((tryGit(['ls-files', '--others', '--exclude-standard', '--', file], root) || '').split('\n').filter(Boolean));
  const lines = others.has(file) ? (fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), 'utf8').split('\n') : [])
    : (tryGit(['diff', '-U0', start || 'HEAD', '--', file], root) || '').split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1));
  return lines.map((l) => l.match(/^\s*[-*]\s+(.+)$/)?.[1]?.trim()).filter((t) => t && !INTERNAL.test(t));
}
export function summaryCovers(summary, entry) {
  const text = summary.toLowerCase();
  const codes = [...entry.matchAll(/`([^`]+)`/g)].map((m) => m[1]).concat(entry.match(/\b[A-Za-z]+(?:[A-Z][a-z]+|[-_][a-z]+)+\b/g) || []);
  if (codes.some((c) => text.includes(c.toLowerCase()))) return true;
  const words = [...new Set((entry.replace(/`[^`]*`/g, ' ').toLowerCase().match(/[\p{L}]{6,}/gu) || []))];
  return words.filter((w) => text.includes(w)).length >= 2;
}
export function summaryGaps(root, start, buffer, summary) {
  const entries = addedEntries(root, start, buffer);
  const text = fs.existsSync(path.join(root, summary)) ? fs.readFileSync(path.join(root, summary), 'utf8') : '';
  return { entries, missing: entries.filter((e) => !summaryCovers(text, e)) };
}

// The History rows a change adds to a spec: table rows under its History heading (History, Histórico, Historial) that
// the diff adds. A spec edited with no new row was once reported as "History updated".
const HISTORY = /^#{1,6}\s*(history|hist[óo]rico|historial|changelog)\b/i;
export function historyRowsAdded(root, start, file) {
  if (!fs.existsSync(path.join(root, file))) return [];
  const text = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
  const others = new Set((tryGit(['ls-files', '--others', '--exclude-standard', '--', file], root) || '').split('\n').filter(Boolean));
  const fresh = others.has(file) ? new Set(text) : new Set(added(root, start, file));
  const rows = [];
  let inHistory = false;
  for (const l of text) {
    if (/^#{1,6}\s/.test(l)) { inHistory = HISTORY.test(l); continue; }
    if (!inHistory || !l.trim().startsWith('|') || /^\|[\s:|-]+\|?\s*$/.test(l.trim())) continue;
    if (fresh.has(l)) rows.push(l.trim());
  }
  // The header row of a new table is not a History entry.
  return rows.filter((r, i) => !(i === 0 && others.has(file) && /\|\s*(date|data|fecha)\s*\|/i.test(r)));
}

// The issue key of the current work: the branch name, else the branch it started from (DEV-1006 for a worktree made
// from it), matched against tracker.issuePattern (or KEY-123).
export function issueKeyOf(root, config) {
  let rx = /\b[A-Z][A-Z0-9]+-\d+\b/;
  try { if (config?.tracker?.issuePattern) rx = new RegExp(config.tracker.issuePattern); } catch {}
  for (const name of [currentBranch(root), resolveStart(root)?.ref]) { const m = name && String(name).match(rx); if (m) return m[0]; }
  return '';
}

// Inputs and properties a component file adds (Angular @Input/@Output and signal input/output/model, Lit @property,
// Vue defineProps keys, Svelte export let), for the check that the spec names each.
const PROP_PATTERNS = [
  /@(?:Input|Output)\([^)]*\)\s*(?:set\s+)?(\w+)/, /^\s*(?:readonly\s+)?(\w+)\s*=\s*(?:input|output|model)(?:\.required)?\s*[<(]/,
  /@property\([^)]*\)\s*(?:declare\s+|accessor\s+)?(\w+)/, /^\s*export\s+let\s+(\w+)/,
];
export function addedProps(lines) {
  const out = new Set();
  for (const l of lines) for (const rx of PROP_PATTERNS) { const m = l.match(rx); if (m && m[1] && m[1].length > 2) out.add(m[1]); }
  return [...out];
}

export function records(root, config, { base } = {}) {
  const start = base || ownBase(root, config);
  const files = changedFiles(root, null, start || undefined).map(norm).filter((f) => !f.startsWith('.zero-friction/') && f !== '.zf-slot');
  const inDiff = new Set(files);
  const specsDir = norm(config.paths?.specs || 'docs/specs');
  const decisions = norm(config.paths?.decisions || 'docs/adr');
  const isDoc = (f) => f.startsWith(`${specsDir}/`) || f.startsWith(`${decisions}/`) || RECORD.test(f) || /\.md$/i.test(f) && /(^|\/)(docs|openspec|specs|\.scratch|\.specify)\//.test(f) || f.startsWith('.claude/') || f.startsWith('.agents/');
  const code = files.filter((f) => !isDoc(f) && !TEST.test(f));
  const items = [];
  const push = (it) => { if (!items.some((x) => x.kind === it.kind && x.file === it.file && x.project === it.project)) items.push(it); };

  // Per project the code touches.
  const byProject = new Map();
  const key = issueKeyOf(root, config);
  const historyBySpec = new Map();
  for (const f of code) {
    const c = configFor(config, f, matches, root);
    const key = c.project?.name || '(workspace)';
    if (!byProject.has(key)) byProject.set(key, { project: c.project, files: [], specs: new Set() });
    const g = byProject.get(key);
    g.files.push(f);
    for (const s of c.specs || []) g.specs.add(s.spec);
  }
  const allSpecs = walk(path.join(root, specsDir), (p) => path.basename(p) === 'spec.md').map((p) => rel(root, p));
  const formats = (() => { try { return detectDocs(root).formats.filter((x) => x.format !== 'zero-friction'); } catch { return []; } })();
  let commits = null;
  try { commits = resolveCommits(root, config); } catch {}
  const buffers = (() => { try { return detectBuffer(root, config); } catch { return []; } })();

  // The release summary follows the migration buffer entry by entry, not only at release.
  for (const bf of buffers.filter((x) => x.buffer).map((x) => norm(x.file)).filter((f) => inDiff.has(f))) {
    const dir = bf.includes('/') ? bf.split('/').slice(0, -1).join('/') : '';
    const summary = [dir && `${dir}/RELEASE-SUMMARY.md`, 'RELEASE-SUMMARY.md'].filter(Boolean).find((f) => fs.existsSync(path.join(root, f)));
    if (!summary) continue;
    const { entries, missing } = summaryGaps(root, start, bf, summary);
    if (!entries.length) continue;
    const project = configFor(config, bf, matches, root).project?.name || '(workspace)';
    push({ kind: 'release summary', project, file: summary, status: missing.length ? 'missing' : 'present',
      why: missing.length ? `${missing.length} of the ${entries.length} new ${bf} entries are not in it: ${missing.slice(0, 3).map((e) => `"${e.slice(0, 60)}"`).join('; ')}${missing.length > 3 ? '; …' : ''}. Add each to the summary in words for people, or mark the entry <!-- internal --> when consumers do not see it (writing-changelogs)` : `covers the ${entries.length} new ${bf} entries` });
  }

  for (const [name, g] of byProject) {
    const p = g.project;
    // zero-friction specs: the ones whose targets match, else a subject folder named after the project.
    const specs = [...g.specs];
    // With no targets, a subject folder named after the project or after a folder or file stem of a changed file
    // (`src/lib/select/select.component.ts` -> `components/select/spec.md`).
    const names = new Set([p?.name, ...g.files.flatMap((f) => [...f.split('/').slice(0, -1), f.split('/').pop().split('.')[0]])].filter((x) => x && x.length > 2 && !['src', 'lib', 'libs', 'apps', 'projects', 'app', 'root'].includes(x)));
    if (!specs.length) {
      specs.push(...allSpecs.filter((s) => names.has(s.split('/').slice(-2, -1)[0])));
    }
    for (const s of specs) {
      const rows = inDiff.has(s) ? historyRowsAdded(root, start, s) : [];
      const noKey = key && rows.length && !rows.some((r) => r.includes(key));
      push({ kind: 'spec', project: name, file: s, status: !inDiff.has(s) || !rows.length ? 'missing' : noKey ? 'check' : 'present',
        why: !inDiff.has(s) ? `${g.files.length} file(s) of ${name} changed; a History row when behavior, API, build or a default changed (writing-specs)`
          : !rows.length ? 'the spec changed but its History table has no new row: add one (date, what changed in this subject, why, issue) (writing-specs)'
          : noKey ? `${rows.length} new History row(s), none with the issue key ${key}: put it in the Issue column` : `${rows.length} new History row(s)` });
      if (rows.length) historyBySpec.set(s, rows);
    }
    // A component changed with no spec at all: name it, so the person decides whether the subject gets one.
    const ui = visualFiles(g.files, evidenceSettings(config)).filter((f) => !TEST.test(f) && !/\.(css|scss|sass|less|svg)$/.test(f));
    if (!specs.length && ui.length) {
      const subject = ui[0].split('/').slice(-2, -1)[0] || ui[0].split('/').pop().split('.')[0];
      push({ kind: 'spec', project: name, file: `${specsDir}/<area>/${subject}/spec.md`, status: 'check',
        why: `no spec found for ${ui.slice(0, 3).join(', ')}${ui.length > 3 ? ', …' : ''}: write one when the subject has behavior or API people rely on (writing-specs), or say in the report why it needs none` });
    }
    // Inputs or properties the change adds that the subject's spec does not name yet, per spec: the one whose subject
    // folder names the changed file, else every spec of the project.
    if (specs.length) {
      const unnamedBySpec = new Map();
      for (const f of g.files.filter((x) => /\.(ts|tsx|js|jsx|vue|svelte)$/.test(x) && !TEST.test(x))) {
        const props = addedProps(added(root, start, f));
        if (!props.length) continue;
        const segs = new Set([...f.split('/').slice(0, -1), f.split('/').pop().split('.')[0]]);
        const own = specs.filter((x) => segs.has(x.split('/').slice(-2, -1)[0]));
        const list = own.length ? own : specs;
        const text = list.map((x) => { try { return fs.readFileSync(path.join(root, x), 'utf8'); } catch { return ''; } }).join('\n');
        for (const p of props.filter((x) => !text.includes(x))) { const k = list[0]; if (!unnamedBySpec.has(k)) unnamedBySpec.set(k, new Set()); unnamedBySpec.get(k).add(p); }
      }
      for (const [spec, set] of unnamedBySpec) {
        const unnamed = [...set];
        push({ kind: 'spec property', project: name, file: spec, status: 'check', why: `new input(s) or propert(ies) the spec does not name: ${unnamed.slice(0, 6).join(', ')}${unnamed.length > 6 ? ', …' : ''}: describe each in the spec's API section, or say why it is internal` });
      }
    }
    // Spec formats the project already keeps (OpenSpec, Spec Kit, mattpocock, its own folders): candidates that name
    // the project, so a format kept beside zero-friction's is not left behind.
    if (names.size) {
      for (const fm of formats) {
        const roots = { openspec: ['openspec'], speckit: ['specs', '.specify'], mattpocock: ['.scratch'], custom: fm.items?.folders || [] }[fm.format] || [];
        const cands = roots.flatMap((r) => walk(path.join(root, r), (q) => /\.md$/i.test(q)))
          .map((q) => rel(root, q))
          .filter((q) => q.toLowerCase().split('/').some((seg) => names.has(seg) || names.has(seg.replace(/\.md$/, ''))) || (() => { try { const t = fs.readFileSync(path.join(root, q), 'utf8'); return p?.path && p.path !== '.' && t.includes(p.path); } catch { return false; } })());
        const reference = (config.docsKeptAsReference || []).includes(fm.format);
        for (const q of cands.slice(0, 5)) push({ kind: `spec (${fm.format}${reference ? ', reference' : ''})`, project: name, file: q, status: inDiff.has(q) ? 'present' : 'check',
          why: inDiff.has(q) ? 'updated' : reference ? `${fm.format} is kept as reference, so the plugin does not write it: say in one line of the report that it now lags, if it does` : `the project also writes ${fm.format} docs and this one is about what changed: update it in that format, or say in one line why it stays` });
      }
    }
    // Library records.
    const library = p?.type === 'library' || (p?.tags || []).some((t) => /npm|publish/i.test(t));
    if (library) {
      const manifest = norm(p.path ? `${p.path}/package.json` : 'package.json');
      const entry = g.files.filter((f) => f === manifest || /(^|\/)(index|public-api|public_api)\.ts$/.test(f) || /ng-package\.json$/.test(f) || /(^|\/)project\.json$/.test(f));
      const source = commits?.source || 'none';
      if (source === 'commits') push({ kind: 'changelog', project: name, file: '(commit message)', status: 'present', why: `${commits.tool || 'the release tool'} builds the changelog from commits: the commit's change lines carry it (writing-commit-messages)` });
      else if (source === 'files') {
        const has = files.some((f) => /^\.changeset\/.+\.md$|^\.nx\/version-plans\/.+\.md$/.test(f));
        push({ kind: 'changelog', project: name, file: commits.tool === 'nx-version-plans' ? '.nx/version-plans/*.md' : '.changeset/*.md', status: has ? 'present' : 'missing', why: has ? 'change file added' : 'the project keeps one change file per user-facing change (writing-changelogs)' });
      }
      const buf = buffers.filter((b) => b.buffer || b.unreleased).map((b) => norm(b.file)).filter((f) => f === norm(`${p.path}/CHANGES.md`) || f === norm(`${p.path}/CHANGELOG.md`) || !f.includes('/'));
      for (const b of [...new Set(buf)]) push({ kind: 'migration buffer', project: name, file: b, status: inDiff.has(b) ? 'present' : (entry.length ? 'missing' : 'check'),
        why: inDiff.has(b) ? 'entry added' : entry.length ? `public entry, manifest or build of ${name} changed (${entry.slice(0, 3).join(', ')}): an entry when consumers see a difference, or one line in the report saying why not` : 'an entry only when consumers have to do something differently' });
      const usage = p.path ? walk(path.join(root, p.path, 'skills'), (q) => path.basename(q) === 'SKILL.md').map((q) => rel(root, q)) : [];
      for (const u of usage) push({ kind: 'usage skill', project: name, file: u, status: inDiff.has(u) ? 'present' : (entry.length ? 'check' : 'check'), why: inDiff.has(u) ? 'updated' : 'consumers\' agents read it: a change only when the way to use the package changes (authoring-skills)' });
      // Java: a folder is a package, so moving classes into folders can make package-private members public. New public
      // types or methods in a published library are API: the person decides (a split of one package into ai/relay and
      // ai/catalog once made a relay's key lookup public, against the project's own visibility rules).
      const widened = publicJava(root, start, g.files.filter((f) => f.endsWith('.java')));
      if (widened.length) push({ kind: 'visibility', project: name, file: widened.slice(0, 4).map((w) => w.name).join(', ') + (widened.length > 4 ? `, +${widened.length - 4}` : ''), status: 'missing',
        why: `${widened.length} new public Java type(s) or method(s) in a published library (${widened.slice(0, 3).map((w) => w.file).join(', ')}): keep them package-private where they were, and ask the person before any becomes public; a split into folders must not widen visibility` });
      const summary = [p.path && `${p.path}/RELEASE-SUMMARY.md`, 'RELEASE-SUMMARY.md'].filter(Boolean).find((f) => fs.existsSync(path.join(root, f)));
      const seen = visualFiles(g.files, evidenceSettings(config)).filter((f) => !TEST.test(f));
      if (summary) push({ kind: 'release summary', project: name, file: summary, status: inDiff.has(summary) ? 'present' : seen.length ? 'check' : 'later',
        why: inDiff.has(summary) ? 'updated' : seen.length ? `people will see a change (${seen.slice(0, 3).join(', ')}${seen.length > 3 ? ', …' : ''}): the summary says what looks or behaves differently, in words for people, unless the change is invisible to consumers (writing-changelogs)` : 'follows each consumer-facing entry of the migration buffer, and is finished at release (writing-changelogs)' });
    }
  }

  // The same History text in several specs: each subject's row says what changed in that subject.
  const byText = new Map();
  for (const [spec, rows] of historyBySpec) for (const r of rows) {
    const t = r.split('|').map((c) => c.trim()).filter(Boolean).slice(1).join(' | ');
    if (!byText.has(t)) byText.set(t, []);
    byText.get(t).push(spec);
  }
  for (const [t, list] of byText) if (list.length > 1) push({ kind: 'history text', project: '(workspace)', file: list.join(', '), status: 'check', why: `the same History row in ${list.length} specs ("${t.slice(0, 70)}"): write in each what changed in that subject` });

  // A tool or workspace decision: workspace-wide files, or executors, builders and dependencies the change swaps.
  const ws = files.filter((f) => WORKSPACE.test(f));
  const terms = decisionTerms(root, start, files);
  if (ws.length || terms.length) {
    const adrs = walk(path.join(root, decisions), (q) => /\.md$/i.test(q)).map((q) => rel(root, q));
    const added = adrs.filter((a) => inDiff.has(a));
    const hits = adrs.filter((a) => { try { const t = fs.readFileSync(path.join(root, a), 'utf8'); return terms.some((x) => t.includes(x)); } catch { return false; } });
    const status = added.length || hits.length ? 'present' : (terms.length ? 'missing' : 'check');
    push({ kind: 'decision record', project: '(workspace)', file: added[0] || hits[0] || `${decisions}/NNNN-<title>.md`, status,
      why: status === 'present' ? (added.length ? 'decision record added' : `an existing record names ${terms.filter((x) => hits.some((h) => fs.readFileSync(path.join(root, h), 'utf8').includes(x))).join(', ')}`)
        : terms.length ? `the change swaps or adds ${terms.slice(0, 4).join(', ')}: a decision record when other projects follow or it sets a workspace convention (recording-decisions); the version stays in package.json`
        : `workspace-wide file(s) changed (${ws.slice(0, 3).join(', ')}): a record only if this sets a convention (recording-decisions)` });
  }

  // Stack and project skills that name a changed file: the line may now be stale.
  const skills = walk(path.join(root, '.claude', 'skills'), (q) => /\.md$/i.test(q)).map((q) => rel(root, q));
  for (const s of skills) {
    if (inDiff.has(s)) continue;
    let t = ''; try { t = fs.readFileSync(path.join(root, s), 'utf8'); } catch { continue; }
    const named = code.filter((f) => f.includes('/') && t.includes(f));
    if (named.length) push({ kind: 'skill', project: '(workspace)', file: s, status: 'check', why: `names ${named.slice(0, 3).join(', ')}, which changed: its line may be stale` });
  }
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
