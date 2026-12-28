#!/usr/bin/env node
// Skill-routing proxy: a model sees the skill listing (name and description of every skill and stack pack) and a
// user message, and names the skill it would load first, or none. Stands in for `claude plugin eval` trigger cases
// when no signed-in Claude Code can run them. Same cases, two listings (before and after a description change).
//
//   node dev/evals/routing/route.mjs listing --ref <git ref|WORKTREE> [--seed 1] [--budget <chars>] [--out <file>]
//   node dev/evals/routing/route.mjs prompt  --ref <git ref|WORKTREE> [--seed 1] [--batch <k|all>/<N>] [--budget <chars>] [--round latest|<name>] [--out-dir <dir>]
//   node dev/evals/routing/route.mjs grade   --answers <file...> [--json]
//   node dev/evals/routing/route.mjs compare --before <file...> --after <file...> [--json]
// Files go to <work>/routing/<date-time>/ (dev/evals/workdir.mjs), never into the repo.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { frontmatter } from '../../../scripts/friction/lint-skill.mjs';
import { workRoot, stamp, outWarning } from '../workdir.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '..', '..', '..');
export const CASES_FILE = path.join(HERE, 'cases.json');
export const WORKTREE = 'WORKTREE';
const SKILL_PATH = /^(skills|stacks)\/[^/]+\/SKILL\.md$/;

export const INSTRUCTION = 'You are Claude Code deciding which skill to load first for the user\'s message. You see only this listing. '
  + 'Answer for each message with the one skill name from the listing, or none when no skill fits. Return JSON {id: name}.';

// Seeded PRNG (mulberry32) and a Fisher-Yates shuffle, so one seed gives one order on every machine.
export function rng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffle(list, seed) {
  const out = [...list];
  const r = rng(seed);
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

// The SKILL.md files of skills/* and stacks/* at a git ref, or in the working tree.
export function readSkills({ repo = REPO, ref = WORKTREE } = {}) {
  let files;
  if (ref === WORKTREE) {
    files = ['skills', 'stacks'].flatMap((top) => {
      const dir = path.join(repo, top);
      if (!fs.existsSync(dir)) return [];
      return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'SKILL.md')))
        .map((e) => `${top}/${e.name}/SKILL.md`);
    }).map((rel) => ({ rel, text: fs.readFileSync(path.join(repo, rel), 'utf8') }));
  } else {
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    files = git('ls-tree', '-r', '--name-only', ref, '--', 'skills', 'stacks').split('\n').filter((p) => SKILL_PATH.test(p))
      .map((rel) => ({ rel, text: git('show', `${ref}:${rel}`) }));
  }
  return files.map(({ rel, text }) => {
    const fm = frontmatter(text) || {};
    // frontmatter() joins indented continuation lines; a YAML block scalar (description: > or |) keeps its indicator there.
    const description = (fm.description || '').replace(/^[>|][+-]?\s+/, '');
    return { name: fm.name || rel.split('/')[1], description, path: rel };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

// The listing text. With a budget, descriptions are dropped from the end of the listing (names stay) until it fits,
// the way Claude Code trims the skill listing when it overflows its share of the context.
export function buildListing({ repo = REPO, ref = WORKTREE, seed = 1, budget } = {}) {
  const skills = shuffle(readSkills({ repo, ref }), seed);
  const full = skills.map((s) => `- ${s.name}: ${s.description}`);
  const lines = [...full];
  const size = () => lines.join('\n').length;
  const dropped = [];
  if (budget) {
    for (let i = lines.length - 1; i >= 0 && size() > budget; i--) { lines[i] = `- ${skills[i].name}`; dropped.push(skills[i].name); }
  }
  const text = lines.join('\n');
  return { text, chars: text.length, fullChars: full.join('\n').length, count: skills.length, names: skills.map((s) => s.name), dropped: dropped.reverse() };
}

export function loadCases(file = CASES_FILE) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

// Batch k of n (1-based) of the cases in a seeded order: the same seed gives the same batches for every ref,
// so before and after see the same messages together.
export function batchOf(cases, { seed = 1, k = 1, n = 1 } = {}) {
  if (!(n >= 1 && k >= 1 && k <= n)) throw new Error(`Bad batch ${k}/${n}`);
  const order = shuffle(cases, seed);
  const size = Math.ceil(order.length / n);
  return order.slice((k - 1) * size, k * size);
}

export function judgePrompt({ listing, batch }) {
  return [
    INSTRUCTION, '',
    '## Skills', '', listing, '',
    '## Messages', '',
    ...batch.map((c) => `- ${c.id}: ${JSON.stringify(c.prompt)}`), '',
    '## Answer', '',
    `Reply with one JSON object and nothing else, one key per message id above (${batch.length} keys), each value a skill name from the listing or "none".`, '',
  ].join('\n');
}

// Answers: a JSON object {id: name}, or text holding one (inside a code fence or after a line of prose).
export function parseAnswers(text) {
  const s = String(text);
  try { return JSON.parse(s); } catch {}
  const fence = s.match(/```(?:json)?\s*\n([\s\S]*?)\n```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch {} }
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(s.slice(a, b + 1));
  throw new Error('No JSON object in the answers');
}

export function normalize(name) {
  const v = String(name ?? '').trim().replace(/^[`"'/]+|[`"'.]+$/g, '').toLowerCase();
  if (!v || v === 'null' || /^(none|no skill|no-skill)$/.test(v)) return 'none';
  return v.replace(/^[\w-]+:(?=[a-z])/, ''); // "zero-friction:reviewing" -> "reviewing"
}

// Trials: one per answer for a case id; several files with the same id (other seeds, other runs) are more trials.
export function trialsFrom(answerMaps) {
  return answerMaps.flatMap((m) => Object.entries(m).map(([id, answer]) => ({ id, answer: normalize(answer) })));
}

const pct = (hit, total) => (total ? hit / total : null);

export function grade(cases, trials) {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const unknown = [...new Set(trials.filter((t) => !byId.has(t.id)).map((t) => t.id))];
  const rows = trials.filter((t) => byId.has(t.id)).map((t) => ({ ...byId.get(t.id), answer: t.answer, ok: t.answer === byId.get(t.id).expect }));
  const answered = new Set(rows.map((r) => r.id));
  const missing = cases.filter((c) => !answered.has(c.id)).map((c) => c.id);
  const acc = (list) => ({ hit: list.filter((r) => r.ok).length, total: list.length, rate: pct(list.filter((r) => r.ok).length, list.length) });
  const trigger = rows.filter((r) => r.kind === 'direct' || r.kind === 'indirect');
  const kinds = {};
  for (const k of ['direct', 'indirect', 'near-miss', 'none']) kinds[k] = acc(rows.filter((r) => r.kind === k));
  const langs = {};
  for (const l of [...new Set(cases.map((c) => c.lang))]) langs[l] = acc(rows.filter((r) => r.lang === l));
  // Hits per skill on its three should-trigger cases: per-case accuracy summed, so several trials give a fraction.
  const perSkill = {};
  for (const c of cases.filter((x) => x.kind === 'direct' || x.kind === 'indirect')) {
    const s = (perSkill[c.expect] ||= { hits: 0, of: 0, missed: [] });
    const tr = rows.filter((r) => r.id === c.id);
    s.of += 1;
    if (!tr.length) continue;
    const share = tr.filter((r) => r.ok).length / tr.length;
    s.hits += share;
    if (share < 1) s.missed.push(`${c.id} (${c.lang} ${c.kind}) -> ${[...new Set(tr.filter((r) => !r.ok).map((r) => r.answer))].join('/')}`);
  }
  // A skill chosen where another skill or none was right.
  const falseTriggers = {};
  for (const r of rows.filter((x) => !x.ok && x.answer !== 'none')) falseTriggers[r.answer] = (falseTriggers[r.answer] || 0) + 1;
  return {
    overall: acc(rows), shouldTrigger: acc(trigger), nearMiss: kinds['near-miss'], none: kinds.none,
    noneFalseTriggers: rows.filter((r) => r.kind === 'none' && r.answer !== 'none').length,
    kinds, langs, heldOut: acc(rows.filter((r) => r.heldOut)), tuned: acc(rows.filter((r) => !r.heldOut)),
    perSkill, falseTriggers, missing, unknown, trials: rows.length,
    wrong: rows.filter((r) => !r.ok).map((r) => ({ id: r.id, expect: r.expect, answer: r.answer })),
  };
}

const fmt = (a) => (a.total ? `${(a.rate * 100).toFixed(1)}% (${a.hit}/${a.total})` : 'n/a');
const hits = (s) => `${Number.isInteger(s.hits) ? s.hits : s.hits.toFixed(2)}/${s.of}`;

export function report(g) {
  const out = [
    `Overall:        ${fmt(g.overall)}`,
    `Should trigger: ${fmt(g.shouldTrigger)}  (direct ${fmt(g.kinds.direct)}, indirect ${fmt(g.kinds.indirect)})`,
    `Near miss:      ${fmt(g.nearMiss)}`,
    `None:           ${fmt(g.none)}  (false triggers: ${g.noneFalseTriggers})`,
    `By language:    ${Object.entries(g.langs).map(([l, a]) => `${l} ${fmt(a)}`).join(', ')}`,
    `Held out:       ${fmt(g.heldOut)}  (rest ${fmt(g.tuned)})`,
  ];
  if (g.missing.length) out.push(`Missing answers: ${g.missing.length} (${g.missing.slice(0, 10).join(', ')}${g.missing.length > 10 ? ', ...' : ''})`);
  if (g.unknown.length) out.push(`Unknown ids ignored: ${g.unknown.join(', ')}`);
  out.push('', 'Per skill (should-trigger hits):');
  for (const [name, s] of Object.entries(g.perSkill).sort(([a], [b]) => a.localeCompare(b))) {
    out.push(`  ${name.padEnd(28)} ${hits(s)}${s.missed.length ? `  missed: ${s.missed.join('; ')}` : ''}`);
  }
  const ft = Object.entries(g.falseTriggers).sort((a, b) => b[1] - a[1]);
  if (ft.length) out.push('', `Chosen wrongly: ${ft.map(([n, c]) => `${n} ${c}`).join(', ')}`);
  return out.join('\n');
}

export function compareGrades(before, after) {
  const skills = [...new Set([...Object.keys(before.perSkill), ...Object.keys(after.perSkill)])].sort();
  const dropped = skills.filter((s) => (after.perSkill[s]?.hits ?? 0) < (before.perSkill[s]?.hits ?? 0) - 1e-9)
    .map((s) => ({ skill: s, before: before.perSkill[s]?.hits ?? 0, after: after.perSkill[s]?.hits ?? 0, of: after.perSkill[s]?.of ?? before.perSkill[s]?.of ?? 0 }));
  const okBefore = new Set(before.wrong.map((w) => w.id));
  const okAfter = new Set(after.wrong.map((w) => w.id));
  const broke = after.wrong.filter((w) => !okBefore.has(w.id));
  const fixed = before.wrong.filter((w) => !okAfter.has(w.id));
  return { dropped, broke, fixed };
}

export function compareReport(before, after) {
  const { dropped, broke, fixed } = compareGrades(before, after);
  const line = (label, key) => `${label.padEnd(16)} ${fmt(key(before)).padEnd(22)} ${fmt(key(after))}`;
  const out = [
    `${''.padEnd(16)} ${'before'.padEnd(22)} after`,
    line('Overall', (g) => g.overall), line('Should trigger', (g) => g.shouldTrigger), line('  direct', (g) => g.kinds.direct),
    line('  indirect', (g) => g.kinds.indirect), line('Near miss', (g) => g.nearMiss), line('None', (g) => g.none),
    ...Object.keys({ ...before.langs, ...after.langs }).map((l) => line(`  ${l}`, (g) => g.langs[l] || { total: 0 })),
    line('Held out', (g) => g.heldOut),
    `${'None triggered'.padEnd(16)} ${String(before.noneFalseTriggers).padEnd(22)} ${after.noneFalseTriggers}`,
    '',
    dropped.length ? `Skills whose hits dropped: ${dropped.map((d) => `${d.skill} ${hits({ hits: d.before, of: d.of })} -> ${hits({ hits: d.after, of: d.of })}`).join(', ')}` : 'No skill lost hits.',
  ];
  if (broke.length) out.push(`Now wrong: ${broke.map((w) => `${w.id} (${w.answer}, expected ${w.expect})`).join('; ')}`);
  if (fixed.length) out.push(`Now right: ${fixed.map((w) => w.id).join(', ')}`);
  return out.join('\n');
}

// --- command line ---

function parse(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { opts._.push(a); continue; }
    const key = a.slice(2);
    if (key === 'json') { opts.json = true; continue; }
    const vals = [];
    while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) vals.push(argv[++i]);
    opts[key] = ['answers', 'before', 'after'].includes(key) ? vals : vals[0];
  }
  return opts;
}

const label = (ref) => String(ref).replace(/[^\w.-]+/g, '-');
// A round folder under <work>/routing/: --out-dir names one, --round latest (or a name) reuses one, otherwise a new
// <date-time> folder, recorded in routing/LATEST so the next prompt (the other ref) can join it with --round latest.
export function outDir(given, round, root = workRoot(), now = new Date()) {
  const base = path.join(root, 'routing');
  const latestFile = path.join(base, 'LATEST');
  let dir;
  if (given) dir = path.resolve(given);
  else if (round === 'latest') {
    if (!fs.existsSync(latestFile)) throw new Error(`No routing round yet under ${base}; leave --round out to start one.`);
    dir = path.join(base, fs.readFileSync(latestFile, 'utf8').trim());
  } else {
    const name = round ? label(round) : stamp(now);
    dir = path.join(base, name);
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(latestFile, name + '\n');
  }
  const warn = outWarning(dir, REPO);
  if (warn) console.error(warn);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const readMaps = (files = []) => files.map((f) => parseAnswers(fs.readFileSync(f, 'utf8')));
const num = (v, def) => (v === undefined ? def : Number(v));

export function main(argv) {
  const [cmd] = argv;
  const o = parse(argv.slice(1));
  const cases = () => loadCases(o.cases ? path.resolve(o.cases) : CASES_FILE);
  const repo = o.repo ? path.resolve(o.repo) : REPO;
  if (cmd === 'listing') {
    const l = buildListing({ repo, ref: o.ref || WORKTREE, seed: num(o.seed, 1), budget: num(o.budget) });
    if (o.out) {
      const warn = outWarning(o.out, REPO);
      if (warn) console.error(warn);
      fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true });
      fs.writeFileSync(o.out, l.text + '\n');
      console.log(`Wrote ${path.resolve(o.out)}`);
    } else console.log(l.text);
    const drops = l.dropped.length ? `; budget ${o.budget}: ${l.dropped.length} descriptions dropped (${l.dropped.join(', ')}), ${l.fullChars} before` : '';
    (o.out ? console.log : console.error)(`${l.count} skills, ${l.chars} characters${drops}`);
    return 0;
  }
  if (cmd === 'prompt') {
    const ref = o.ref || WORKTREE;
    const seed = num(o.seed, 1);
    const [kk, nn] = String(o.batch || 'all/1').split('/');
    const n = Number(nn);
    const ks = kk === 'all' ? Array.from({ length: n }, (_, i) => i + 1) : [Number(kk)];
    const l = buildListing({ repo, ref, seed, budget: num(o.budget) });
    const dir = outDir(o['out-dir'], o.round);
    const all = cases();
    for (const k of ks) {
      const batch = batchOf(all, { seed, k, n });
      const base = `${label(ref)}-seed${seed}${o.budget ? `-budget${o.budget}` : ''}-batch${k}of${n}`;
      const file = path.join(dir, `prompt-${base}.md`);
      fs.writeFileSync(file, judgePrompt({ listing: l.text, batch }));
      console.log(`${file}\n  ${batch.length} messages; answers go to ${path.join(dir, `answers-${base}.json`)}`);
    }
    console.log(`Listing: ${l.count} skills, ${l.chars} characters${l.dropped.length ? ` (${l.dropped.length} descriptions dropped by the budget)` : ''}`);
    return 0;
  }
  if (cmd === 'grade') {
    if (!o.answers?.length) { console.error('grade needs --answers <file...>'); return 2; }
    const g = grade(cases(), trialsFrom(readMaps(o.answers)));
    console.log(o.json ? JSON.stringify(g, null, 2) : report(g));
    return 0;
  }
  if (cmd === 'compare') {
    if (!o.before?.length || !o.after?.length) { console.error('compare needs --before <file...> --after <file...>'); return 2; }
    const all = cases();
    const b = grade(all, trialsFrom(readMaps(o.before)));
    const a = grade(all, trialsFrom(readMaps(o.after)));
    console.log(o.json ? JSON.stringify({ before: b, after: a, ...compareGrades(b, a) }, null, 2) : compareReport(b, a));
    return 0;
  }
  console.error('Usage: route.mjs listing|prompt|grade|compare (see the header of this file)');
  return 2;
}

const isMain = (() => { try { return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]); } catch { return false; } })();
if (isMain) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
