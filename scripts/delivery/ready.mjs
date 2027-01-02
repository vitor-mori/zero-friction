#!/usr/bin/env node
// What still stands between a delivery and the word "ready" (to test, to review, to merge), in one list: the plan's
// open items, pending decisions and blocks not done; a breaking change without the person's OK recorded in the plan;
// the final review not recorded, or older than the last change; the records the change owes (records.mjs); new files
// without a folder or test of their own (checks/new-units.mjs); and the evidence the config asks for when the change is
// visual (evidence/check.mjs); and the full check (commands.fullCheck) on the tree. A delivery was once reported ready with 26 open items, decisions the person had already
// taken still pending, a block not done, no final review and half of its evidence.
//
// Each item is `missing` or `check`, and has an owner: `agent` for what a script or the session can do (the review,
// the full check, records, evidence, the manual test list, blocks and plan items), which is done now and never handed
// on as "still open"; `person` for what only the person can give (a pending decision, the OK for a break, a decision
// record still Status: proposed that the delivery's specs link or the change edits: ready/proposed-decisions.mjs). A delivery
// is reported as not ready only with person items left (a session once fixed a review's findings and stopped with the
// review, evidence, manual test and full check listed as "still missing before the PR"). An item of the agent's that
// cannot be done here (no browser starts, a service it cannot reach) goes to the person with its reason through a
// "Blocked here:" line in the plan's State, so the exit gate stops asking for it and the next session reads why.
//
// The files a delivery answers for are its own, not the whole branch's: those its plan's and blocks' `Files:` lines
// name, plus what changed on the branch or since `--since` (the commit the session started at; the exit gate passes
// it) that no open delivery's `Files:` names (a glob that matches nothing in the repository names nothing). A delivery
// with no `Files:` line takes only the files no other delivery names.
// Three deliveries in one worktree once got the same twenty items each, eight times over.
// Usage:
//   ready.mjs <id> [--dir <delivery folder>] [--since <commit>] [--json]          exit 1 while an item is missing
//   ready.mjs reviewed <id> [--by <who>] [--findings <n>] [--dir <delivery folder>]
//     records the final review in the plan's State (run-delivery calls it after its review; the main session after
//     its own reviewer agent)
//   ready.mjs overlaps <id> [--dir <delivery folder>] [--json]
//     the blocks that may run in parallel (no Depends on path between them) and whose Files globs reach the same
//     file (ready/block-overlap.mjs); exit 1 when there is one. planning-deliveries runs it after writing the blocks
//   ready.mjs blocked <id> <kind> --why "<reason>" [--dir <delivery folder>]   (--clear removes it)
//     the agent's items of that kind (review, full check, record, evidence, manual test, files, plan) cannot be done
//     here: they become the person's, with the reason
import { workingTree } from '../checks/full-check/tree.mjs';
import { pushVerification } from './push.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, deliveryDir, evidenceDir, PLUGIN_ROOT } from '../lib/config.mjs';
import { readDelivery, listDeliveries, lf } from '../lib/delivery.mjs';
import { changedFiles, tryGit } from '../lib/run.mjs';
import { matches } from '../lib/glob.mjs';
import { ownBase } from '../lib/branch-start.mjs';
import { evidenceSettings, visualFiles, confinedVisual } from '../lib/evidence.mjs';
import { records } from './records.mjs';
import { newUnits } from '../checks/new-units.mjs';
import { checkEvidence } from '../evidence/check.mjs';
import { fullCheckItems, fullCheckStatus, workingChanges, untrackedFiles, untrackedNote } from '../checks/full-check.mjs';
import { isUnchecked, onlyUnchecked } from '../lib/unchecked.mjs';
import { proposedDecisions } from './ready/proposed-decisions.mjs';
import { deliveryOverlaps, describeOverlap } from './ready/block-overlap.mjs';

// A Decided line that names the breaking change: the person's OK, in the plan, where the next session reads it.
const BREAK_OK = /^\s*-?\s*Decided:.*\b(break|breaking|quebra|quebrar|quebrando|rompe|ruptura|incompatib|public api|api p[uú]blica)/im;
const REVIEWED = /^Reviewed:[ \t]*(\S+)(.*)$/m;
// The person did the manual test themselves: "Manual test: done by Ana (2026-12-28)".
const MANUAL_DONE = /^\s*[-*]?\s*Manual test:\s*(done|feito|feita|conclu[ií]d[oa])\s+(by|por)\s+\S/im;
export const manualTestDone = (plan) => MANUAL_DONE.test(lf(plan));

export function reviewedAt(plan) {
  const m = plan.match(REVIEWED);
  if (!m) return null;
  const t = Date.parse(m[1]);
  const tree = (m[2].match(/\btree ([0-9a-f]{40,64})\b/) || [])[1] || '';
  return Number.isNaN(t) ? null : { at: t, text: `${m[1]}${m[2]}`.trim(), tree };
}

// The working tree as a git tree object (tracked and untracked files, .gitignore kept), written through a copy of the
// index so the real one is not touched: what the review saw, compared by content later. Null outside git.
export function workTree(root) { return workingTree(root); }

// File types where whitespace carries no meaning, so a formatter's change of spaces or line ends is no change after the
// review. Everywhere else (Python, YAML, Makefiles, Markdown, shell) indentation or a tab is part of the code.
const WHITESPACE_FREE = /\.(?:[cm]?[jt]sx?|java|css|scss|less|html?|json)$/i;

// Files whose content differs between two trees, whitespace-only changes left out where whitespace means nothing
// (WHITESPACE_FREE), or null when a tree is gone (git gc removes the unreferenced ones after a while).
export function changedBetween(root, from, to) {
  if (!from || !to || tryGit(['cat-file', '-e', `${from}^{tree}`], root) === null) return null;
  const names = (ws) => {
    const out = tryGit(['diff', '--numstat', '-z', ...(ws ? ['-w'] : []), '--no-renames', from, to], root);
    return out === null ? null : out.split('\0').filter(Boolean).map((l) => l.split('\t').slice(2).join('\t')).filter(Boolean);
  };
  const all = names(false);
  const content = names(true);
  if (all === null || content === null) return null;
  const real = new Set(content);
  return new Set(all.filter((f) => real.has(f) || !WHITESPACE_FREE.test(f)));
}

// The ignore rule that keeps a delivery's evidence folder out of git ("<file>:<line>: <pattern>"), or '' when git takes
// it (or the folder is outside this repository).
export function evidenceIgnored(root, edir) {
  const rel = path.relative(root, path.join(edir, 'x.mp4'));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return '';
  const out = tryGit(['check-ignore', '-v', '--no-index', '--', rel.split(path.sep).join('/')], root);
  const m = (out || '').match(/^([^:]+):(\d+):(\S+)\t/);
  return m && !m[3].startsWith('!') ? `${m[1]}:${m[2]}: ${m[3]}` : '';
}

// The commit HEAD stood on at `at` (ms), from HEAD's reflog (newest first), or null when the reflog does not reach
// back that far.
export function headAt(root, at) {
  const out = tryGit(['reflog', 'show', '--date=unix', '--format=%H %gd', 'HEAD'], root);
  for (const line of (out || '').split('\n')) {
    const m = line.match(/^([0-9a-f]{40,64}) \S*@\{(\d+)\}/);
    if (m && Number(m[2]) <= Math.floor(at / 1000)) return m[1];
  }
  return null;
}

// Writes, replaces (the first line `match` finds) or, with line null, removes a line of the plan's State section.
function setStateLine(planFile, match, line) {
  const raw = fs.readFileSync(planFile, 'utf8');
  const crlf = raw.includes('\r\n');
  let text = lf(raw);
  if (line === null) text = text.replace(new RegExp(`${match.source}\\n?`, match.flags.replace('g', '')), '');
  else if (match.test(text)) text = text.replace(match, line);
  else if (/^## State/m.test(text)) text = text.replace(/(^## State[^\n]*\n(?:(?!^## ).*\n?)*)/m, (s) => `${s.replace(/\n*$/, '\n')}${line}\n${/\n\n$/.test(s) ? '\n' : ''}`);
  else text = `${text.replace(/\n*$/, '\n')}\n## State (updated at every stop)\n\n${line}\n`;
  // A plan checked out with Windows line ends is written back with them.
  fs.writeFileSync(planFile, crlf ? text.replace(/\n/g, '\r\n') : text);
  return line;
}

// Writes or replaces the plan's "Reviewed:" line in its State section.
// `tree` is the reviewed content (workTree), so a later format, amend or install that changes no content does not
// read as a change after the review (a session once got "924 file(s) changed after the review" from file times).
export function markReviewed(planFile, { by = 'reviewer', findings, now = new Date(), tree = '' } = {}) {
  return setStateLine(planFile, REVIEWED, `Reviewed: ${now.toISOString().replace(/\.\d{3}Z$/, 'Z')} by ${by}${findings !== undefined && findings !== '' ? `, ${findings} finding(s)` : ''}${tree ? `, tree ${tree}` : ''}`);
}

// The kinds of item ready.mjs gives; `blocked` takes one of these.
export const KINDS = ['plan', 'decision', 'review', 'record', 'files', 'manual test', 'evidence', 'full check'];
const BLOCKED = /^Blocked here:[ \t]*([a-z ]+?):[ \t]*(.+)$/gm;
const blockedLine = (kind) => new RegExp(`^Blocked here:[ \\t]*${kind}:.*$`, 'm');

// The plan's "Blocked here:" lines: kind → reason.
export function blockedHere(plan) {
  return new Map([...lf(plan).matchAll(BLOCKED)].map((m) => [m[1].trim(), m[2].trim()]));
}

// Writes (or, with clear, removes) the line that says the agent's items of one kind cannot be done here, and why.
export function markBlocked(planFile, kind, { why, clear = false, now = new Date() } = {}) {
  const k = String(kind || '').replace(/-/g, ' ').trim().toLowerCase();
  if (!KINDS.includes(k)) throw new Error(`Unknown kind "${kind}": one of ${KINDS.join(', ')}.`);
  if (clear) { setStateLine(planFile, blockedLine(k), null); return `cleared: ${k}`; }
  if (!why || !String(why).trim()) throw new Error('blocked needs --why "<reason>": what keeps it from being done here.');
  return setStateLine(planFile, blockedLine(k), `Blocked here: ${k}: ${String(why).trim().replace(/\s+/g, ' ')} (${now.toISOString().slice(0, 10)})`);
}

// The numbered or bulleted lines of the plan's "Manual test" section.
export function manualTest(plan) {
  const m = plan.match(/^## Manual test[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m);
  return m ? m[1].split('\n').filter((l) => /^\s*(\d+[.)]|[-*])\s+\S/.test(l)) : [];
}

// The paths and globs of a delivery's `Files:` lines, in the plan and in its block files (commas inside braces kept).
export function deliveryGlobs(dir) {
  const texts = [];
  try { texts.push(lf(fs.readFileSync(path.join(dir, 'plan.md'), 'utf8'))); } catch {}
  try { for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.md') && n !== 'plan.md')) texts.push(lf(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch {}
  const out = [];
  // The colon is required (`Files:`, `**Files:**`, `**Files**:`): a heading or a sentence that starts with "Files" is
  // no list of paths.
  for (const t of texts) for (const m of t.matchAll(/^\s*[-*]?\s*(?:\*\*)?Files(?::(?:\*\*)?|\*\*:)[ \t]*(.+)$/gm)) {
    let depth = 0; let cur = '';
    for (const ch of `${m[1]},`) {
      if (ch === '{') depth++; else if (ch === '}') depth--;
      if (ch === ',' && depth <= 0) { out.push(cur); cur = ''; } else cur += ch;
    }
  }
  return [...new Set(out.map((g) => g.trim().replace(/^[`'"]+|[`'"]+$/g, '').replace(/^\.\//, '').trim())
    .filter((g) => g && !/^(none|nenhum|-|n\/a)$/i.test(g) && !g.includes('{{') && !/\s/.test(g)))];
}

// True when one of the globs names the file (a plain path also names what is under it; `dir/*` what is under dir).
export function globsName(globs, file) {
  return globs.some((g) => {
    if (/[*?{]/.test(g)) return matches(g, file) || (/\/\*{1,2}$/.test(g) && file.startsWith(g.replace(/\*+$/, '')));
    const p = g.replace(/\/+$/, '');
    return file === p || file.startsWith(`${p}/`);
  });
}

// The `Files:` globs that name something in the repository (tracked, untracked and not ignored, or among `known`, the
// branch's changes, deleted files included): a glob that matches nothing (a typo, a folder that was never made) claims
// nothing, so it does not hide a file from every delivery.
export function liveGlobs(root, globs, known = []) {
  if (!globs.length) return globs;
  const out = tryGit(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], root);
  if (out === null) return globs;
  const files = [...new Set([...out.split('\0').filter(Boolean), ...known])];
  return globs.filter((g) => files.some((f) => globsName([g], f)));
}

// The files a delivery answers for (see the top of this file): its own `Files:` among the branch's changes, the
// session's changes since `since` that no other open delivery names, and always the branch's changes no open delivery
// names (with or without `since`: push.mjs asks without it, and a file the plans leave out still owes its review).
export function deliveryFiles(root, dir, { branch = [], since = null, others = null } = {}) {
  const session = since ? changedFiles(root, null, since).filter((f) => !f.startsWith('.zero-friction/') && f !== '.zf-slot') : [];
  const known = [...branch, ...session];
  const own = liveGlobs(root, deliveryGlobs(dir), known);
  const rest = (others ?? listDeliveries(path.dirname(dir)).filter((d) => path.resolve(d.dir) !== path.resolve(dir)).map((d) => deliveryGlobs(d.dir))).map((g) => liveGlobs(root, g, known)).filter((g) => g.length);
  const claimed = (f) => rest.some((g) => globsName(g, f));
  const mine = (f) => own.length && globsName(own, f);
  return [...new Set([...branch.filter((f) => mine(f) || !claimed(f)), ...session.filter((f) => mine(f) || !claimed(f))])];
}

// Spec subjects and decision records the change edits that the plan does not name: [{ what, fix }].
export function unlisted(config, files, plan, specs = []) {
  const out = [];
  const specsDir = String(config.paths?.specs || 'docs/specs').replace(/\/+$/, '');
  const decisionsDir = String(config.paths?.decisions || 'docs/adr').replace(/\/+$/, '');
  const subjects = new Set();
  for (const f of files) {
    if (!f.startsWith(`${specsDir}/`)) continue;
    const parts = f.slice(specsDir.length + 1).split('/');
    if (parts.length >= 3) subjects.add(`${parts[0]}/${parts[1]}`);
  }
  for (const s of subjects) if (!specs.includes(s)) out.push({ what: `the change edits the spec ${s}, which the plan's Specs line does not list`, fix: `add ${s} to the Specs line (its History row comes from there)` });
  for (const f of files) {
    if (!f.startsWith(`${decisionsDir}/`) || !/\.md$/i.test(f) || /(^|\/)(readme|index|template)\.md$/i.test(f)) continue;
    const base = f.split('/').pop();
    if (!plan.includes(base) && !plan.includes(base.replace(/\.md$/i, ''))) out.push({ what: `the change edits the decision record ${f}, which the plan does not name`, fix: `add it to the plan's Decisions line, with what the delivery decides or changes in it` });
  }
  return out;
}

// `scope` (a set of paths), when given, narrows the items that come from the branch's files (records, Java visibility
// among them, new files without a folder or test, specs and decision records the plan does not list) to those paths:
// the exit gate passes what the session changed when the session only touched one of the delivery's files, so a small
// fix there is not charged with what other sessions left in the same branch commit.
export function readiness(root, config, id, { dir = deliveryDir(root, id), since = null, scope = null } = {}) {
  const planFile = path.join(dir, 'plan.md');
  if (!fs.existsSync(planFile)) throw new Error(`No delivery ${id} at ${dir}`);
  const plan = fs.readFileSync(planFile, 'utf8');
  const d = readDelivery(dir);
  const items = [];
  const add = (status, kind, what, fix, owner = 'agent') => items.push({ status, kind, what, fix, owner });
  if (d.items.open) add('missing', 'plan', `${d.items.open} of ${d.items.total} item(s) still open`, 'do each one and tick it done with its check; one only the person can do (they said they would) goes on the Limits line with who does it, and one the person agreed to leave out goes on a "Left out" line');
  if (d.pending.length) add('missing', 'plan', `${d.pending.length} pending decision(s): ${d.pending.map((p) => p.text.split('\n')[0]).join('; ').slice(0, 200)}`, 'ask them, or, when the person already answered, write "Decided: <question> → <answer> (date)" and clear the pending line', 'person');
  const notDone = d.blocks.filter((b) => b.status !== 'done');
  const waiting = notDone.filter((b) => /decision|blocked/.test(b.status));
  const toFinish = notDone.filter((b) => !waiting.includes(b));
  // Blocks still to run that may run in parallel and reach the same file (ready/block-overlap.mjs).
  if (toFinish.length) { try { for (const o of deliveryOverlaps(root, dir)) add('check', 'plan', describeOverlap(o), `set "Depends on: ${o.a}" in ${o.b} (or the reverse), or merge the two blocks, before they run`); } catch {} }
  if (toFinish.length) add('missing', 'plan', `block(s) not done: ${toFinish.map((b) => `${b.name} (${b.status})`).join(', ')}`, 'finish them (implementing, or run-delivery for the blocks left), then merge their state into the plan');
  if (waiting.length) add('missing', 'plan', `block(s) waiting on the person: ${waiting.map((b) => `${b.name} (${b.status})`).join(', ')}`, 'ask the decision the block names, then finish it', 'person');
  if (d.blocks.some((b) => b.publicApiChanged) && !BREAK_OK.test(plan)) add('missing', 'decision', 'a block changed the public API and the plan has no "Decided:" line with the person\'s OK for the break', 'ask for the OK (base rule 4), then write "Decided: <what breaks> → OK (<who>, date)" in the plan', 'person');
  const rev = reviewedAt(plan);
  const start = ownBase(root, config);
  const branch = changedFiles(root, null, start || undefined).filter((f) => !f.startsWith('.zero-friction/') && f !== '.zf-slot');
  const files = deliveryFiles(root, dir, { branch, since });
  const own = scope ? files.filter((f) => scope.has(f)) : files;
  const only = new Set(own);
  // A change made only of paths no check reads (agent tooling: settings, instructions, skills) needs a quick look, not
  // the reviewer's full round, and an edit to one of them after the review does not ask for another (lib/unchecked.mjs).
  // The branch changed, but nothing of this delivery: no review is owed for it (another delivery's files are that one's).
  const tooling = onlyUnchecked(config, files);
  if (!files.length && branch.length) { /* nothing of this delivery to review */ }
  else if (!rev && tooling) add('check', 'review', `only agent tooling changed (${files.slice(0, 3).join(', ')}${files.length > 3 ? ', …' : ''})`, `read the diff once yourself; no reviewer round is needed, and ready.mjs reviewed ${id} --by "<who looked>" records the look`);
  else if (!rev) add('missing', 'review', 'no final review recorded', `run the reviewer on the whole change (reviewing), fix its blockers, then ready.mjs reviewed ${id}`);
  else {
    // By content when the review recorded its tree; else (a record made before 0.45.0, or a tree git removed since)
    // by content against the commit HEAD stood on at the review's time (headAt); by file time only when the reflog
    // has none. File times alone once counted 680 files after a review that 103 had changed since: a rebuild and
    // the checkouts of a restart touch every file.
    const now = workTree(root);
    const byContent = changedBetween(root, rev.tree, rev.tree ? now : null) || changedBetween(root, headAt(root, rev.at), now);
    const later = files.filter((f) => !isUnchecked(config, f)).filter((f) => {
      if (byContent) return byContent.has(f);
      try { return fs.statSync(path.join(root, f)).mtimeMs > rev.at + 1000; } catch { return false; }
    });
    if (later.length) add('check', 'review', `${later.length} file(s) changed after the review of ${rev.text.split(' ')[0]}: ${later.slice(0, 3).join(', ')}${later.length > 3 ? ', …' : ''}`, 'when more than records changed, review again what changed since (reviewing, the same lenses), fix its blockers, then ready.mjs reviewed');
  }
  try { if (own.length) for (const r of records(root, config, { only }).items.filter((x) => x.status === 'missing')) add('missing', 'record', `${r.kind}: ${r.file}`, r.why); } catch {}
  // The specs and decision records the change edits are named in the plan, so the History rows, the review and the
  // next session see them (a plan once left out an ADR and a spec the work changed, and went stale).
  for (const u of unlisted(config, own, plan, d.specs)) add('missing', 'plan', u.what, u.fix);
  // A decision the session proposed and the person has not confirmed: a rule the delivery follows only on their word.
  try {
    // Only a record this delivery writes or names asks the person; one a spec merely links (answered in an earlier
    // delivery, or kept proposed in the record itself) is named as a check, so the same question does not come back.
    for (const p of proposedDecisions(root, config, { files: own, subjects: d.specs, plan })) if (p.from !== 'the change' && p.from !== 'the plan') add('check', 'decision', `${p.adr} is still Status: proposed and ${p.from} links it`, 'the spec follows a rule not yet confirmed: say so in the report; ask only when this change depends on the choice'); else add('missing', 'decision', `${p.adr} is still Status: proposed and ${p.from === 'the change' ? 'the change edits it' : p.from === 'the plan' ? 'the plan\'s Decisions line names it' : `${p.from} links it`}`, `ask the person to confirm or reject it (with its Decision in one line and your recommendation); on a yes set Status: accepted, on a no Status: rejected and take its rule out of the specs that follow it; to keep it proposed, write "Decided: ${path.posix.basename(p.adr, '.md')} stays proposed (<who>, date)" in the plan`, 'person');
  } catch {}
  try { if (own.length) for (const u of newUnits(root, config, { only }).items) add(u.status, 'files', `${u.kind}: ${u.file}`, u.why); } catch {}
  const settings = evidenceSettings(config);
  const ui = config.ui?.storybookUrl || (config.ui?.playgrounds || []).length;
  // The evidence sits beside the plan (or under paths.evidence of the plan's checkout), also when this runs in the
  // delivery worktree with --dir pointing at the plan.
  const edir = evidenceDir(path.resolve(dir, '..', '..', '..'), config, id);
  // Agent tooling is never a visible change, whatever its extension (a skill's .html template).
  const looked = files.filter((f) => !isUnchecked(config, f));
  const visual = visualFiles(looked, settings).length > 0;
  // One component's look (styles or template in one folder, lib/evidence.mjs confinedVisual): one screenshot is the
  // evidence, and no manual test list, video or servers are asked for (a max-width on a tree once took an hour of
  // evidence, test list and servers).
  const single = visual && confinedVisual(looked, settings);
  // A visible change reaches the person with its servers running and a test script, before they are asked to validate
  // or commit (a session once asked for the commit and left both to the person).
  if (ui && visual && !single && !manualTest(plan).length && !manualTestDone(plan)) add('missing', 'manual test', 'the change is visible and the plan has no "## Manual test" list', `start the servers that show it with \`node "${PLUGIN_ROOT}/scripts/ui/serve.mjs"\` and leave them running (never hand the person the commands), then add a "## Manual test" section at the end of plan.md (plans made before 0.34.0 lack it) that starts with their URLs and has one numbered line per change: where to open it, what to do, what to see`);
  if (ui && (visual || fs.existsSync(edir))) {
    for (const e of checkEvidence(edir, settings, { visual, single }).items) add(e.status, 'evidence', e.what, e.fix.replaceAll('<delivery>', id));
  }
  // With deliveriesInGit the plan travels to the other machine, and its evidence must go with it: a .gitignore line
  // once kept the videos of one machine out, and the session on the other had none (evidenceIgnored).
  const ignored = config.deliveriesInGit ? evidenceIgnored(root, edir) : '';
  if (ignored) add('check', 'evidence', `the evidence folder is ignored by git (${ignored}), so it does not travel with the plan (deliveriesInGit)`, 'take that line out of the ignore file, so the evidence goes with the plan and the pipeline strips both after the merge');
  // The full check on the tree that would be reported: missing whenever it never passed on that tree, uncommitted
  // changes included, since full-check.mjs records a pass for them as staged (a dirty tree once read as ready with no
  // full check); a check only when git cannot write the tree of those changes, so no pass can be recorded.
  // Only when the push would ask for it (push.mjs pushVerification): with a PR pipeline that runs the full suite and a
  // change the affected checks cover, the push needs those, which the exit gate and push.mjs run, not the full check.
  let wantsFull = true;
  try { wantsFull = pushVerification(root, config, loadConfig(root).layers).full; } catch {}
  if (fullCheckItems(config).length && wantsFull) {
    try {
      const s = fullCheckStatus(root, config);
      const changes = workingChanges(root);
      const dirty = changes === null || changes.length > 0;
      const untracked = untrackedNote(untrackedFiles(changes));
      const recordable = !dirty || (changes !== null && workingTree(root) !== null);
      if (!s.stamped) add(recordable ? 'missing' : 'check', 'full check', dirty ? `commands.fullCheck has not passed on these uncommitted changes${untracked ? ` (${untracked})` : ''}${recordable ? ': full-check.mjs records the pass for them as staged, and the commit made from them keeps it' : ': git cannot write their tree, so no pass can be recorded until they are staged'}` : 'commands.fullCheck has not passed on this tree', 'run full-check.mjs and report each item by name' + (dirty ? '; say in the report that it ran on uncommitted changes' : ''));
    } catch {}
  }
  // What the session said it cannot do here goes to the person, with its reason.
  const blocked = blockedHere(plan);
  for (const i of items) {
    if (i.owner === 'person' || !blocked.has(i.kind)) continue;
    i.owner = 'person';
    i.what = `${i.what} (cannot be done here: ${blocked.get(i.kind)})`;
    i.fix = `tell the person why and what they can do; once it can be done here, \`ready.mjs blocked ${id} "${i.kind}" --clear\` and do it`;
  }
  return { id, dir, ready: !items.some((i) => i.status === 'missing'), items, files, ...(single ? { smallVisual: true } : {}) };
}

// The items split by who does them: `agent` (missing, done now), `person` (missing, only they can give it) and
// `checks` (look at these; the agent's to look at too).
export function byOwner(r) {
  const missing = r.items.filter((i) => i.status === 'missing');
  return { agent: missing.filter((i) => i.owner !== 'person'), person: missing.filter((i) => i.owner === 'person'), checks: r.items.filter((i) => i.status !== 'missing') };
}

const line = (i) => `- ${i.status} ${i.kind}: ${i.what} → ${i.fix}`;

export function describeReadiness(r) {
  if (!r.items.length) return `${r.id} is ready: plan closed out, review recorded, records, files and evidence complete.`;
  const { agent, person, checks } = byOwner(r);
  const out = [r.ready ? `${r.id} is ready; look at these:` : `${r.id} is not ready.`];
  if (agent.length) out.push('Yours, do them now (a script or you can do each one; never report them as still open):', ...agent.map(line));
  if (person.length) out.push(`Needs the person (ask them in one round${agent.length ? ' while you do the rest' : ''}; the delivery is reported as not ready only with these):`, ...person.map(line));
  if (checks.length) out.push(...(r.ready ? [] : ['To look at:']), ...checks.map(line));
  return out.join('\n');
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'clear']);
  const { root, config } = loadConfig();
  const reviewed = _[0] === 'reviewed';
  const blocked = _[0] === 'blocked';
  const overlaps = _[0] === 'overlaps';
  const id = reviewed || blocked || overlaps ? _[1] : _[0];
  if (!id || (blocked && !_[2])) { console.error('Usage: ready.mjs <id> [--dir <folder>] [--since <commit>] [--json] | ready.mjs reviewed <id> [--by <who>] [--findings <n>] [--dir <folder>] | ready.mjs overlaps <id> [--dir <folder>] [--json] | ready.mjs blocked <id> <kind> --why "<reason>" [--clear] [--dir <folder>]'); process.exit(2); }
  const dir = typeof flags.dir === 'string' ? path.resolve(flags.dir) : deliveryDir(root, id);
  try {
    if (blocked) {
      const line = markBlocked(path.join(dir, 'plan.md'), _.slice(2).join(' '), { why: typeof flags.why === 'string' ? flags.why : '', clear: !!flags.clear });
      console.log(flags.json ? JSON.stringify({ id, line }) : line);
      process.exit(0);
    }
    if (overlaps) {
      if (!fs.existsSync(path.join(dir, 'plan.md'))) throw new Error(`No delivery ${id} at ${dir}`);
      const o = deliveryOverlaps(root, dir);
      console.log(flags.json ? JSON.stringify({ id, overlaps: o }, null, 2) : o.length ? o.map((x) => `${describeOverlap(x)}: set Depends on, or merge them`).join('\n') : `${id}: no two blocks that run in parallel share a file.`);
      process.exit(o.length ? 1 : 0);
    }
    if (reviewed) {
      const line = markReviewed(path.join(dir, 'plan.md'), { by: typeof flags.by === 'string' ? flags.by : 'reviewer', findings: flags.findings !== undefined ? String(flags.findings) : undefined, tree: workTree(root) || '' });
      console.log(flags.json ? JSON.stringify({ id, line }) : line);
      process.exit(0);
    }
    const r = readiness(root, config, id, { dir, since: typeof flags.since === 'string' ? flags.since : null });
    console.log(flags.json ? JSON.stringify(r, null, 2) : describeReadiness(r));
    process.exit(r.ready ? 0 : 1);
  } catch (e) { console.error(e.message); process.exit(1); }
}
