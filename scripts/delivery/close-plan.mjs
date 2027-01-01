#!/usr/bin/env node
// Closes a delivery: prints History rows for its specs and deletes the folder. It refuses (unless --force) while
// items, decisions or blocks are open, or while evidence in the folder was never attached.
// --check: exit 1 if any delivery folder is committed or staged (run before opening a PR), unless the plans travel in
// the PR and the merge pipeline takes them out (deliveriesOnMerge "pipeline", strip-deliveries.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, deliveryDir, DELIVERIES, evidenceDir, evidenceKept } from '../lib/config.mjs';
import { readDelivery, validId } from '../lib/delivery.mjs';
import { evidenceSettings } from '../lib/evidence.mjs';
import { tryGit } from '../lib/run.mjs';
import { clearBase } from '../lib/worktree-base.mjs';
import { issueKeyOf } from './records.mjs';
import { readRecord } from '../tracker/issue-updates.mjs';
import { attachTargets } from '../evidence/note.mjs';

// True when the project's plans go into the PR and the pipeline after the merge takes them out of the base
// (deliveriesInGit on, deliveriesOnMerge "pipeline"): the PR does not wait for them to leave, and closing a plan
// leaves its committed folder for that pipeline instead of adding a commit (one more PR pipeline run) to remove it.
export function strippedOnMerge(config) {
  return !!config?.deliveriesInGit && config?.deliveriesOnMerge === 'pipeline';
}

export function trackedDeliveryFiles(root, config) {
  const rel = DELIVERIES;
  const head = tryGit(['ls-tree', '-r', '--name-only', 'HEAD', '--', rel], root) || '';
  const staged = tryGit(['diff', '--cached', '--name-only', '--diff-filter=AM', '--', rel], root) || '';
  const deletedStaged = new Set((tryGit(['diff', '--cached', '--name-only', '--diff-filter=D', '--', rel], root) || '').split('\n').filter(Boolean));
  return [...new Set([...head.split('\n'), ...staged.split('\n')].filter((f) => f && !deletedStaged.has(f)))];
}

// The Issue column: the delivery id when it is an issue key, else the plan's "Issue:" line, else the key in the
// branch or the branch it started from (a worktree made from ACME-100 works for ACME-100), else the delivery id, so
// a row always says which work wrote it.
export function historyRows(d, date, config, { issueKey = '' } = {}) {
  let pattern = /^[A-Z][A-Z0-9]+-\d+$/;
  try { if (config?.tracker?.issuePattern) pattern = new RegExp(`^(?:${config.tracker.issuePattern})$`); } catch {}
  const issue = pattern.test(d.id) ? d.id : (d.issue || issueKey || d.id);
  // The plan's Reason line says why; without it, the State summary with the block prefixes taken out. A spec of its
  // own gets its own line ("Reason (components/select): ..."), so two specs do not get the same row.
  const summary = (d.state['Summary'] || '').split('\n')[0].replace(/(^|\s)[\w.-]+ \([\w-]+\):\s*/g, '$1').trim();
  const reason = d.reason || (summary && summary !== 'not started' ? summary : '') || '-';
  const specs = d.specs.length ? d.specs : ['<subject spec>'];
  const rows = specs.map((spec) => ({ spec, row: [date, (d.specChanges || {})[spec] || d.title || d.id, (d.specReasons || {})[spec] || reason, issue] }));
  if (rows.length > 1 && new Set(rows.map((r) => r.row.slice(1, 3).join('|'))).size < rows.length) for (const r of rows) r.same = true;
  return rows;
}

// "Issue:", "Change (<spec>):" and "Reason (<spec>):" lines of a plan.
export function planRowParts(plan) {
  const per = (word) => Object.fromEntries([...plan.matchAll(new RegExp(`^${word} \\(([^)]+)\\):[ \\t]*(.+)$`, 'gm'))].map((m) => [m[1].trim(), m[2].trim()]));
  return { issue: (plan.match(/^Issue:[ \t]*(\S+)/m) || [])[1] || '', specReasons: per('Reason'), specChanges: per('Change') };
}

// A History row for this delivery that is already in the spec (written during the work, as the small path does):
// a table row naming the issue key, or the same reason when there is no key. Such a row is marked present, so
// it is not added twice. The spec is <paths.specs>/<area>/<subject>/spec.md, or <area>/<subject>.md in the old layout.
export function markPresentRows(home, config, rows) {
  const specsDir = path.join(home, config?.paths?.specs || 'docs/specs');
  return rows.map((r) => {
    const file = [path.join(specsDir, r.spec, 'spec.md'), path.join(specsDir, `${r.spec}.md`)].find((f) => fs.existsSync(f));
    if (!file) return r;
    const [, , reason, issue] = r.row;
    const needle = issue && issue !== '-' ? issue : reason;
    if (!needle || needle === '-') return r;
    const present = fs.readFileSync(file, 'utf8').split('\n').some((l) => l.trim().startsWith('|') && l.split('|').map((c) => c.trim()).includes(needle));
    return present ? { ...r, present: true } : r;
  });
}

// The evidence folder that closing would delete unsent, or null: evidence kept inside the delivery folder (not
// paths.evidence elsewhere), with at least one file, no record that attach.mjs sent it (issue-updates.json, event
// merged, action evidence) and somewhere to send it (evidence.attachTo and a tracker or git host: attachTargets).
export function unsentEvidence(root, config, id) {
  if (evidenceKept(root, config) || !attachTargets(config, evidenceSettings(config)).length) return null;
  const dir = evidenceDir(root, config, id);
  const hasFiles = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).some((e) => (e.isDirectory() ? hasFiles(path.join(d, e.name)) : true)); } catch { return false; } };
  if (!hasFiles(dir)) return null;
  return readRecord(root, id).some((r) => r.event === 'merged' && r.action === 'evidence') ? null : dir;
}

export function closePlan(root, config, id, { force = false, dryRun = false, date = new Date().toISOString().slice(0, 10) } = {}) {
  // The id names a folder that is deleted: one with .. or a separator would reach another.
  if (!validId(id)) throw new Error(`Invalid delivery id ${id}: use letters, digits, dot, dash or underscore.`);
  const dir = deliveryDir(root, id);
  // The checkout that holds the plan: git and the backlog item are read there, not in another worktree.
  const home = path.resolve(dir, '..', '..', '..');
  if (!fs.existsSync(path.join(dir, 'plan.md'))) throw new Error(`No delivery ${id} at ${dir}`);
  const d = { ...readDelivery(dir), ...planRowParts(fs.readFileSync(path.join(dir, 'plan.md'), 'utf8')) };
  let issueKey = '';
  try { issueKey = issueKeyOf(home, config); } catch {}
  const problems = [];
  if (d.items.open) problems.push(`${d.items.open} item(s) still open`);
  if (d.pending.length) problems.push(`${d.pending.length} pending decision(s)`);
  const notDone = d.blocks.filter((b) => b.status !== 'done');
  if (notDone.length) problems.push(`block(s) not done: ${notDone.map((b) => b.name).join(', ')}`);
  const evidence = unsentEvidence(root, config, id);
  if (evidence) problems.push(`the evidence in ${path.relative(home, evidence).split(path.sep).join('/')} was never attached and goes with the folder: send it first (evidence/attach.mjs --id ${id}, after the person's yes) or close with --force when they agree to lose it`);
  if (problems.length && !force) return { closed: false, problems, rows: markPresentRows(home, config, historyRows(d, date, config, { issueKey })) };
  const rows = markPresentRows(home, config, historyRows(d, date, config, { issueKey }));
  // A delivery started from a backlog item deletes the item in the same PR.
  const backlogRel = (fs.readFileSync(path.join(dir, 'plan.md'), 'utf8').match(/^Backlog:\s*(\S+)\s*$/m) || [])[1] || '';
  // Only a file inside paths.backlog is deleted: the line is read from plan.md, which anyone editing the plan writes.
  const backlogRoot = path.resolve(home, config?.paths?.backlog || 'docs/backlog');
  const backlogFile = backlogRel ? path.resolve(home, backlogRel) : '';
  const insideBacklog = !!backlogFile && backlogFile.startsWith(backlogRoot + path.sep);
  const backlog = insideBacklog && fs.existsSync(backlogFile) && fs.statSync(backlogFile).isFile() ? backlogRel : '';
  const backlogOutside = backlogRel && !insideBacklog ? backlogRel : '';
  const rel = path.relative(home, dir);
  // A plan the PR carries for the merge pipeline to strip stays as it is: removing it here would need one more commit.
  const leftForPipeline = strippedOnMerge(config) && !!tryGit(['ls-files', '--', rel], home);
  if (!dryRun) {
    clearBase(root, `delivery/${id}`);
    if (!leftForPipeline) {
      const tracked = tryGit(['ls-files', '--', rel], home);
      if (tracked) tryGit(['rm', '-r', '-q', '--', rel], home);
      fs.rmSync(dir, { recursive: true, force: true });
    }
    if (backlog) {
      const brel = path.relative(home, backlogFile);
      if (tryGit(['ls-files', '--', brel], home)) tryGit(['rm', '-q', '--', brel], home);
      fs.rmSync(backlogFile, { force: true });
    }
  }
  return { closed: !dryRun, dryRun, problems, rows, backlog, ...(backlogOutside ? { backlogOutside } : {}), ...(leftForPipeline ? { leftForPipeline: true } : {}) };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'check', 'force', 'dry-run']);
  const { root, config } = loadConfig();
  if (flags.check) {
    const files = trackedDeliveryFiles(root, config);
    if (files.length && strippedOnMerge(config)) { console.log(`Delivery plans in git (${files.length} file(s)): they go with the PR, and the pipeline after the merge takes them out (deliveriesOnMerge: pipeline).`); process.exit(0); }
    if (files.length) { console.error(`Delivery plans are still in git; remove them before the PR (git rm -r --cached):\n${files.join('\n')}`); process.exit(1); }
    console.log('No delivery plan in git.'); process.exit(0);
  }
  if (!_[0]) { console.error('Usage: close-plan.mjs <id> [--force] [--dry-run] [--json] | --check'); process.exit(2); }
  try {
    const r = closePlan(root, config, _[0], { force: !!flags.force, dryRun: !!flags['dry-run'] });
    if (flags.json) console.log(JSON.stringify(r, null, 2));
    else {
      if (!r.closed && !r.dryRun) console.log(`Not closed: ${r.problems.join('; ')}. Use --force only if the person agreed.`);
      console.log(`${r.dryRun ? 'Would add' : r.closed ? 'Add' : 'Rows to add later'} these History rows:`);
      for (const x of r.rows) console.log(x.present ? `- ${x.spec}: already has a row for this delivery; do not add it again` : `- ${x.spec}: | ${x.row.join(' | ')} |`);
      if (r.rows.some((x) => x.same && !x.present)) console.log('These rows say the same in every spec: write in each what changed in that subject (or put "Change (<spec>):" and "Reason (<spec>):" lines in the plan).');
      if (r.leftForPipeline) console.log("The delivery folder stays committed in this branch: the pipeline after the merge takes it out of the base (deliveriesOnMerge: pipeline).");
      if (r.backlogOutside) console.log(`The plan's Backlog line names ${r.backlogOutside}, outside ${config.paths?.backlog || 'docs/backlog'}: left as is.`);
      if (r.backlog) console.log(`${r.dryRun ? 'Would delete' : r.closed ? 'Deleted' : 'Will delete'} the backlog item ${r.backlog}; commit the deletion with the History rows.`);
    }
    process.exit(r.closed || r.dryRun ? 0 : 1);
  } catch (e) { console.error(e.message); process.exit(1); }
}
