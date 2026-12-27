#!/usr/bin/env node
// What still stands between a delivery and the word "ready" (to test, to review, to merge), in one list: the plan's
// open items, pending decisions and blocks not done; a breaking change without the person's OK recorded in the plan;
// the final review not recorded, or older than the last change; the records the change owes (records.mjs); new files
// without a folder or test of their own (checks/new-units.mjs); and the evidence the config asks for when the change is
// visual (evidence/check.mjs); and the full check (commands.fullCheck) on the tree. A delivery was once reported ready with 26 open items, decisions the person had already
// taken still pending, a block not done, no final review and half of its evidence.
//
// Each item is `missing` (do it, or report the delivery as not ready and say what is open) or `check`.
// Usage:
//   ready.mjs <id> [--dir <delivery folder>] [--json]          exit 1 while an item is missing
//   ready.mjs reviewed <id> [--by <who>] [--findings <n>] [--dir <delivery folder>]
//     records the final review in the plan's State (run-delivery calls it after its review; the main session after
//     its own reviewer agent)
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, deliveryDir, evidenceDir } from '../lib/config.mjs';
import { readDelivery, lf } from '../lib/delivery.mjs';
import { changedFiles } from '../lib/run.mjs';
import { ownBase } from '../lib/branch-start.mjs';
import { evidenceSettings, visualFiles } from '../lib/evidence.mjs';
import { records } from './records.mjs';
import { newUnits } from '../checks/new-units.mjs';
import { checkEvidence } from '../evidence/check.mjs';
import { fullCheckItems, fullCheckStatus, workingChanges, untrackedFiles, untrackedNote } from '../checks/full-check.mjs';

// A Decided line that names the breaking change: the person's OK, in the plan, where the next session reads it.
const BREAK_OK = /^\s*-?\s*Decided:.*\b(break|breaking|quebra|quebrar|quebrando|rompe|ruptura|incompatib|public api|api p[uú]blica)/im;
const REVIEWED = /^Reviewed:[ \t]*(\S+)(.*)$/m;

export function reviewedAt(plan) {
  const m = plan.match(REVIEWED);
  if (!m) return null;
  const t = Date.parse(m[1]);
  return Number.isNaN(t) ? null : { at: t, text: `${m[1]}${m[2]}`.trim() };
}

// Writes or replaces the plan's "Reviewed:" line in its State section.
export function markReviewed(planFile, { by = 'reviewer', findings, now = new Date() } = {}) {
  const raw = fs.readFileSync(planFile, 'utf8');
  const crlf = raw.includes('\r\n');
  let text = lf(raw);
  const line = `Reviewed: ${now.toISOString().replace(/\.\d{3}Z$/, 'Z')} by ${by}${findings !== undefined && findings !== '' ? `, ${findings} finding(s)` : ''}`;
  if (REVIEWED.test(text)) text = text.replace(REVIEWED, line);
  else if (/^## State/m.test(text)) text = text.replace(/(^## State[^\n]*\n(?:(?!^## ).*\n?)*)/m, (s) => `${s.replace(/\n*$/, '\n')}${line}\n${/\n\n$/.test(s) ? '\n' : ''}`);
  else text = `${text.replace(/\n*$/, '\n')}\n## State (updated at every stop)\n\n${line}\n`;
  // A plan checked out with Windows line ends is written back with them.
  fs.writeFileSync(planFile, crlf ? text.replace(/\n/g, '\r\n') : text);
  return line;
}

// The numbered or bulleted lines of the plan's "Manual test" section.
export function manualTest(plan) {
  const m = plan.match(/^## Manual test[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m);
  return m ? m[1].split('\n').filter((l) => /^\s*(\d+[.)]|[-*])\s+\S/.test(l)) : [];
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

export function readiness(root, config, id, { dir = deliveryDir(root, id) } = {}) {
  const planFile = path.join(dir, 'plan.md');
  if (!fs.existsSync(planFile)) throw new Error(`No delivery ${id} at ${dir}`);
  const plan = fs.readFileSync(planFile, 'utf8');
  const d = readDelivery(dir);
  const items = [];
  const add = (status, kind, what, fix) => items.push({ status, kind, what, fix });
  if (d.items.open) add('missing', 'plan', `${d.items.open} of ${d.items.total} item(s) still open`, 'tick each item done with its check, or move what is left out to a "Left out" line the person agreed to');
  if (d.pending.length) add('missing', 'plan', `${d.pending.length} pending decision(s): ${d.pending.map((p) => p.text.split('\n')[0]).join('; ').slice(0, 200)}`, 'ask them, or, when the person already answered, write "Decided: <question> → <answer> (date)" and clear the pending line');
  const notDone = d.blocks.filter((b) => b.status !== 'done');
  if (notDone.length) add('missing', 'plan', `block(s) not done: ${notDone.map((b) => `${b.name} (${b.status})`).join(', ')}`, 'finish them, or report the delivery as not ready with what is left');
  if (d.blocks.some((b) => b.publicApiChanged) && !BREAK_OK.test(plan)) add('missing', 'decision', 'a block changed the public API and the plan has no "Decided:" line with the person\'s OK for the break', 'ask for the OK (base rule 4), then write "Decided: <what breaks> → OK (<who>, date)" in the plan');
  const rev = reviewedAt(plan);
  const start = ownBase(root, config);
  const files = changedFiles(root, null, start || undefined).filter((f) => !f.startsWith('.zero-friction/') && f !== '.zf-slot');
  if (!rev) add('missing', 'review', 'no final review recorded', `run the reviewer on the whole change (reviewing), fix its blockers, then ready.mjs reviewed ${id}`);
  else {
    const later = files.filter((f) => { try { return fs.statSync(path.join(root, f)).mtimeMs > rev.at + 1000; } catch { return false; } });
    if (later.length) add('check', 'review', `${later.length} file(s) changed after the review of ${rev.text.split(' ')[0]}: ${later.slice(0, 3).join(', ')}${later.length > 3 ? ', …' : ''}`, 'review again when more than records changed, then ready.mjs reviewed');
  }
  try { for (const r of records(root, config).items.filter((x) => x.status === 'missing')) add('missing', 'record', `${r.kind}: ${r.file}`, r.why); } catch {}
  // The specs and decision records the change edits are named in the plan, so the History rows, the review and the
  // next session see them (a plan once left out an ADR and a spec the work changed, and went stale).
  for (const u of unlisted(config, files, plan, d.specs)) add('missing', 'plan', u.what, u.fix);
  try { for (const u of newUnits(root, config).items) add(u.status, 'files', `${u.kind}: ${u.file}`, u.why); } catch {}
  const settings = evidenceSettings(config);
  const ui = config.ui?.storybookUrl || (config.ui?.playgrounds || []).length;
  // The evidence sits beside the plan (or under paths.evidence of the plan's checkout), also when this runs in the
  // delivery worktree with --dir pointing at the plan.
  const edir = evidenceDir(path.resolve(dir, '..', '..', '..'), config, id);
  const visual = visualFiles(files, settings).length > 0;
  // A visible change reaches the person with its servers running and a test script, before they are asked to validate
  // or commit (a session once asked for the commit and left both to the person).
  if (ui && visual && !manualTest(plan).length) add('missing', 'manual test', 'the change is visible and the plan has no "## Manual test" list', 'start Storybook and the playgrounds that show it on this checkout\'s ports (ports.mjs), then add a "## Manual test" section at the end of plan.md (plans made before 0.34.0 lack it) with one numbered line per change: where to open it, what to do, what to see');
  if (ui && (visual || fs.existsSync(edir))) {
    for (const e of checkEvidence(edir, settings, { visual }).items) add(e.status, 'evidence', e.what, e.fix.replaceAll('<delivery>', id));
  }
  // The full check on the tree that would be reported: missing on a committed tree it never passed on; a check while
  // changes are not committed (staged deliveries), where the pass cannot be recorded.
  if (fullCheckItems(config).length) {
    try {
      const s = fullCheckStatus(root);
      const changes = workingChanges(root);
      const dirty = changes === null || changes.length > 0;
      const untracked = untrackedNote(untrackedFiles(changes));
      if (!s.stamped) add(dirty ? 'check' : 'missing', 'full check', dirty ? `commands.fullCheck cannot be recorded while changes are not committed${untracked ? ` (${untracked})` : ''}` : 'commands.fullCheck has not passed on this tree', 'run full-check.mjs and report each item by name' + (dirty ? '; say in the report that it ran on uncommitted changes' : ''));
    } catch {}
  }
  return { id, dir, ready: !items.some((i) => i.status === 'missing'), items };
}

export function describeReadiness(r) {
  if (!r.items.length) return `${r.id} is ready: plan closed out, review recorded, records, files and evidence complete.`;
  const head = r.ready ? `${r.id} is ready; look at these:` : `${r.id} is not ready. Do these, or report it as not ready with what is open:`;
  return [head, ...[...r.items].sort((a, b) => (a.status === b.status ? 0 : a.status === 'missing' ? -1 : 1)).map((i) => `- ${i.status} ${i.kind}: ${i.what} → ${i.fix}`)].join('\n');
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  const reviewed = _[0] === 'reviewed';
  const id = reviewed ? _[1] : _[0];
  if (!id) { console.error('Usage: ready.mjs <id> [--dir <folder>] [--json] | ready.mjs reviewed <id> [--by <who>] [--findings <n>] [--dir <folder>]'); process.exit(2); }
  const dir = typeof flags.dir === 'string' ? path.resolve(flags.dir) : deliveryDir(root, id);
  try {
    if (reviewed) {
      const line = markReviewed(path.join(dir, 'plan.md'), { by: typeof flags.by === 'string' ? flags.by : 'reviewer', findings: flags.findings !== undefined ? String(flags.findings) : undefined });
      console.log(flags.json ? JSON.stringify({ id, line }) : line);
      process.exit(0);
    }
    const r = readiness(root, config, id, { dir });
    console.log(flags.json ? JSON.stringify(r, null, 2) : describeReadiness(r));
    process.exit(r.ready ? 0 : 1);
  } catch (e) { console.error(e.message); process.exit(1); }
}
