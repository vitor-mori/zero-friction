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
// on as "still open"; `person` for what only the person can give (a pending decision, the OK for a break). A delivery
// is reported as not ready only with person items left (a session once fixed a review's findings and stopped with the
// review, evidence, manual test and full check listed as "still missing before the PR"). An item of the agent's that
// cannot be done here (no browser starts, a service it cannot reach) goes to the person with its reason through a
// "Blocked here:" line in the plan's State, so the exit gate stops asking for it and the next session reads why.
// Usage:
//   ready.mjs <id> [--dir <delivery folder>] [--json]          exit 1 while an item is missing
//   ready.mjs reviewed <id> [--by <who>] [--findings <n>] [--dir <delivery folder>]
//     records the final review in the plan's State (run-delivery calls it after its review; the main session after
//     its own reviewer agent)
//   ready.mjs blocked <id> <kind> --why "<reason>" [--dir <delivery folder>]   (--clear removes it)
//     the agent's items of that kind (review, full check, record, evidence, manual test, files, plan) cannot be done
//     here: they become the person's, with the reason
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, deliveryDir, evidenceDir, PLUGIN_ROOT } from '../lib/config.mjs';
import { readDelivery, lf } from '../lib/delivery.mjs';
import { changedFiles } from '../lib/run.mjs';
import { ownBase } from '../lib/branch-start.mjs';
import { evidenceSettings, visualFiles } from '../lib/evidence.mjs';
import { records } from './records.mjs';
import { newUnits } from '../checks/new-units.mjs';
import { checkEvidence } from '../evidence/check.mjs';
import { fullCheckItems, fullCheckStatus, workingChanges, untrackedFiles, untrackedNote } from '../checks/full-check.mjs';
import { isUnchecked, onlyUnchecked } from '../lib/unchecked.mjs';

// A Decided line that names the breaking change: the person's OK, in the plan, where the next session reads it.
const BREAK_OK = /^\s*-?\s*Decided:.*\b(break|breaking|quebra|quebrar|quebrando|rompe|ruptura|incompatib|public api|api p[uú]blica)/im;
const REVIEWED = /^Reviewed:[ \t]*(\S+)(.*)$/m;

export function reviewedAt(plan) {
  const m = plan.match(REVIEWED);
  if (!m) return null;
  const t = Date.parse(m[1]);
  return Number.isNaN(t) ? null : { at: t, text: `${m[1]}${m[2]}`.trim() };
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
export function markReviewed(planFile, { by = 'reviewer', findings, now = new Date() } = {}) {
  return setStateLine(planFile, REVIEWED, `Reviewed: ${now.toISOString().replace(/\.\d{3}Z$/, 'Z')} by ${by}${findings !== undefined && findings !== '' ? `, ${findings} finding(s)` : ''}`);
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
  const add = (status, kind, what, fix, owner = 'agent') => items.push({ status, kind, what, fix, owner });
  if (d.items.open) add('missing', 'plan', `${d.items.open} of ${d.items.total} item(s) still open`, 'do each one and tick it done with its check; one only the person can do (they said they would) goes on the Limits line with who does it, and one the person agreed to leave out goes on a "Left out" line');
  if (d.pending.length) add('missing', 'plan', `${d.pending.length} pending decision(s): ${d.pending.map((p) => p.text.split('\n')[0]).join('; ').slice(0, 200)}`, 'ask them, or, when the person already answered, write "Decided: <question> → <answer> (date)" and clear the pending line', 'person');
  const notDone = d.blocks.filter((b) => b.status !== 'done');
  const waiting = notDone.filter((b) => /decision|blocked/.test(b.status));
  const toFinish = notDone.filter((b) => !waiting.includes(b));
  if (toFinish.length) add('missing', 'plan', `block(s) not done: ${toFinish.map((b) => `${b.name} (${b.status})`).join(', ')}`, 'finish them (implementing, or run-delivery for the blocks left), then merge their state into the plan');
  if (waiting.length) add('missing', 'plan', `block(s) waiting on the person: ${waiting.map((b) => `${b.name} (${b.status})`).join(', ')}`, 'ask the decision the block names, then finish it', 'person');
  if (d.blocks.some((b) => b.publicApiChanged) && !BREAK_OK.test(plan)) add('missing', 'decision', 'a block changed the public API and the plan has no "Decided:" line with the person\'s OK for the break', 'ask for the OK (base rule 4), then write "Decided: <what breaks> → OK (<who>, date)" in the plan', 'person');
  const rev = reviewedAt(plan);
  const start = ownBase(root, config);
  const files = changedFiles(root, null, start || undefined).filter((f) => !f.startsWith('.zero-friction/') && f !== '.zf-slot');
  // A change made only of paths no check reads (agent tooling: settings, instructions, skills) needs a quick look, not
  // the reviewer's full round, and an edit to one of them after the review does not ask for another (lib/unchecked.mjs).
  const tooling = onlyUnchecked(config, files);
  if (!rev && tooling) add('check', 'review', `only agent tooling changed (${files.slice(0, 3).join(', ')}${files.length > 3 ? ', …' : ''})`, `read the diff once yourself; no reviewer round is needed, and ready.mjs reviewed ${id} --by "<who looked>" records the look`);
  else if (!rev) add('missing', 'review', 'no final review recorded', `run the reviewer on the whole change (reviewing), fix its blockers, then ready.mjs reviewed ${id}`);
  else {
    const later = files.filter((f) => !isUnchecked(config, f)).filter((f) => { try { return fs.statSync(path.join(root, f)).mtimeMs > rev.at + 1000; } catch { return false; } });
    if (later.length) add('check', 'review', `${later.length} file(s) changed after the review of ${rev.text.split(' ')[0]}: ${later.slice(0, 3).join(', ')}${later.length > 3 ? ', …' : ''}`, 'when more than records changed, review again what changed since (reviewing, the same lenses), fix its blockers, then ready.mjs reviewed');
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
  // Agent tooling is never a visible change, whatever its extension (a skill's .html template).
  const visual = visualFiles(files.filter((f) => !isUnchecked(config, f)), settings).length > 0;
  // A visible change reaches the person with its servers running and a test script, before they are asked to validate
  // or commit (a session once asked for the commit and left both to the person).
  if (ui && visual && !manualTest(plan).length) add('missing', 'manual test', 'the change is visible and the plan has no "## Manual test" list', `start the servers that show it with \`node "${PLUGIN_ROOT}/scripts/ui/serve.mjs"\` and leave them running (never hand the person the commands), then add a "## Manual test" section at the end of plan.md (plans made before 0.34.0 lack it) that starts with their URLs and has one numbered line per change: where to open it, what to do, what to see`);
  if (ui && (visual || fs.existsSync(edir))) {
    for (const e of checkEvidence(edir, settings, { visual }).items) add(e.status, 'evidence', e.what, e.fix.replaceAll('<delivery>', id));
  }
  // The full check on the tree that would be reported: missing on a committed tree it never passed on; a check while
  // changes are not committed (staged deliveries), where the pass cannot be recorded.
  if (fullCheckItems(config).length) {
    try {
      const s = fullCheckStatus(root, config);
      const changes = workingChanges(root);
      const dirty = changes === null || changes.length > 0;
      const untracked = untrackedNote(untrackedFiles(changes));
      if (!s.stamped) add(dirty ? 'check' : 'missing', 'full check', dirty ? `commands.fullCheck cannot be recorded while changes are not committed${untracked ? ` (${untracked})` : ''}` : 'commands.fullCheck has not passed on this tree', 'run full-check.mjs and report each item by name' + (dirty ? '; say in the report that it ran on uncommitted changes' : ''));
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
  return { id, dir, ready: !items.some((i) => i.status === 'missing'), items };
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
  const id = reviewed || blocked ? _[1] : _[0];
  if (!id || (blocked && !_[2])) { console.error('Usage: ready.mjs <id> [--dir <folder>] [--json] | ready.mjs reviewed <id> [--by <who>] [--findings <n>] [--dir <folder>] | ready.mjs blocked <id> <kind> --why "<reason>" [--clear] [--dir <folder>]'); process.exit(2); }
  const dir = typeof flags.dir === 'string' ? path.resolve(flags.dir) : deliveryDir(root, id);
  try {
    if (blocked) {
      const line = markBlocked(path.join(dir, 'plan.md'), _.slice(2).join(' '), { why: typeof flags.why === 'string' ? flags.why : '', clear: !!flags.clear });
      console.log(flags.json ? JSON.stringify({ id, line }) : line);
      process.exit(0);
    }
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
