import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmp, write, git, PLUGIN } from './helpers.mjs';
import {
  readSkills, buildListing, batchOf, judgePrompt, parseAnswers, normalize, trialsFrom, grade, compareGrades, loadCases, shuffle, outDir,
} from '../evals/routing/route.mjs';

const ROUTE = path.join(PLUGIN, 'dev', 'evals', 'routing', 'route.mjs');
// The plugin's skills and stack packs, counted from the folders, so a new skill needs no edit here.
const skillNames = () => ['skills', 'stacks'].flatMap((top) => fs.readdirSync(path.join(PLUGIN, top)).filter((d) => fs.existsSync(path.join(PLUGIN, top, d, 'SKILL.md'))));
const skill = (name, description) => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nBody.\n`;

function skillRepo() {
  const root = tmp('zf-route-');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  write(root, 'skills/alpha/SKILL.md', skill('alpha', 'Does alpha things.\n  Continues on a second line.\n  And a third.'));
  write(root, 'skills/beta/SKILL.md', skill('beta', '"Quoted beta description."'));
  write(root, 'stacks/gamma/SKILL.md', skill('gamma', '>\n  Folded gamma\n  description.'));
  write(root, 'skills/beta/references/notes.md', '---\nname: not-a-skill\ndescription: x\n---\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'init');
  write(root, 'skills/alpha/SKILL.md', skill('alpha', 'Short alpha.'));
  write(root, 'stacks/delta/SKILL.md', skill('delta', 'New delta, not committed.'));
  return root;
}

test('listing: multi-line, quoted and folded descriptions, at a ref and in the working tree', () => {
  const repo = skillRepo();
  const atRef = readSkills({ repo, ref: 'HEAD' });
  assert.deepEqual(atRef.map((s) => s.name), ['alpha', 'beta', 'gamma'], 'only skills/*/SKILL.md and stacks/*/SKILL.md');
  assert.equal(atRef[0].description, 'Does alpha things. Continues on a second line. And a third.');
  assert.equal(atRef[1].description, 'Quoted beta description.');
  assert.equal(atRef[2].description, 'Folded gamma description.');
  const wt = readSkills({ repo, ref: 'WORKTREE' });
  assert.deepEqual(wt.map((s) => s.name), ['alpha', 'beta', 'delta', 'gamma']);
  assert.equal(wt[0].description, 'Short alpha.', 'the working tree, not the commit');

  const l = buildListing({ repo, ref: 'HEAD', seed: 7 });
  assert.equal(l.count, 3);
  assert.equal(l.chars, l.text.length);
  for (const s of atRef) assert.ok(l.text.split('\n').includes(`- ${s.name}: ${s.description}`));
  assert.equal(buildListing({ repo, ref: 'HEAD', seed: 7 }).text, l.text, 'one seed, one order');
  const orders = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => buildListing({ repo, ref: 'HEAD', seed }).names.join()));
  assert.ok(orders.size > 1, 'seeds change the order');
});

test('listing: a budget drops descriptions from the end and keeps every name', () => {
  const repo = skillRepo();
  const full = buildListing({ repo, ref: 'HEAD', seed: 1 });
  const last = full.names.at(-1);
  const cut = buildListing({ repo, ref: 'HEAD', seed: 1, budget: full.chars - 5 });
  assert.ok(cut.chars <= full.chars - 5);
  assert.deepEqual(cut.dropped, [last]);
  assert.equal(cut.text.split('\n').at(-1), `- ${last}`);
  const tiny = buildListing({ repo, ref: 'HEAD', seed: 1, budget: 10 });
  assert.deepEqual(tiny.text.split('\n'), full.names.map((n) => `- ${n}`), 'over budget even with names only: names stay');
  assert.equal(buildListing({ repo, ref: 'HEAD', seed: 1, budget: full.chars }).dropped.length, 0);
});

test('batches: even split, every case once, same batches for any ref, no expected answer in the prompt', () => {
  const cases = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, prompt: `message ${i}`, expect: i % 2 ? 'alpha' : 'none', kind: 'direct', lang: 'en', heldOut: false }));
  const parts = [1, 2, 3].map((k) => batchOf(cases, { seed: 3, k, n: 3 }));
  assert.deepEqual(parts.map((p) => p.length), [4, 4, 2]);
  assert.deepEqual(parts.flat().map((c) => c.id).sort(), cases.map((c) => c.id).sort());
  assert.deepEqual(batchOf(cases, { seed: 3, k: 2, n: 3 }), parts[1]);
  assert.throws(() => batchOf(cases, { k: 4, n: 3 }), /Bad batch/);
  const p = judgePrompt({ listing: '- alpha: Does alpha.', batch: parts[0] });
  assert.match(p, /You are Claude Code deciding which skill to load first/);
  assert.match(p, /- alpha: Does alpha\./);
  for (const c of parts[0]) assert.ok(p.includes(`- ${c.id}: "${c.prompt}"`));
  assert.doesNotMatch(p, /expect|heldOut|direct/);
  assert.deepEqual(shuffle([1, 2, 3], 5), shuffle([1, 2, 3], 5));
});

test('answers: bare JSON, fenced JSON, prose around it, names normalized', () => {
  assert.deepEqual(parseAnswers('{"a":"x"}'), { a: 'x' });
  assert.deepEqual(parseAnswers('Here you go:\n```json\n{"a": "x"}\n```\n'), { a: 'x' });
  assert.deepEqual(parseAnswers('Answer: {"a": "x"} done'), { a: 'x' });
  assert.throws(() => parseAnswers('no json'), /No JSON/);
  assert.equal(normalize(' `zero-friction:Reviewing` '), 'reviewing');
  assert.equal(normalize('None'), 'none');
  assert.equal(normalize(null), 'none');
  assert.equal(normalize('working-in-nx'), 'working-in-nx');
});

test('grade: overall, kinds, per-skill hits, none false triggers, held out, and compare', () => {
  const cases = [
    { id: 'c1', expect: 'alpha', kind: 'direct', lang: 'en', heldOut: false },
    { id: 'c2', expect: 'alpha', kind: 'indirect', lang: 'en', heldOut: true },
    { id: 'c3', expect: 'alpha', kind: 'indirect', lang: 'pt', heldOut: false },
    { id: 'c4', expect: 'beta', kind: 'near-miss', lang: 'en', heldOut: false },
    { id: 'c5', expect: 'none', kind: 'none', lang: 'en', heldOut: false },
    { id: 'c6', expect: 'none', kind: 'none', lang: 'pt', heldOut: true },
  ];
  const before = grade(cases, trialsFrom([{ c1: 'alpha', c2: 'alpha', c3: 'beta', c4: 'beta', c5: 'none', c6: 'alpha', zz: 'alpha' }]));
  assert.deepEqual([before.overall.hit, before.overall.total], [4, 6]);
  assert.deepEqual([before.shouldTrigger.hit, before.shouldTrigger.total], [2, 3]);
  assert.deepEqual([before.nearMiss.hit, before.none.hit, before.noneFalseTriggers], [1, 1, 1]);
  assert.deepEqual([before.heldOut.hit, before.heldOut.total], [1, 2]);
  assert.deepEqual([before.langs.pt.hit, before.langs.pt.total], [0, 2]);
  assert.equal(before.perSkill.alpha.hits, 2);
  assert.equal(before.perSkill.alpha.of, 3);
  assert.deepEqual(before.falseTriggers, { beta: 1, alpha: 1 });
  assert.deepEqual(before.unknown, ['zz']);
  assert.deepEqual(before.missing, []);

  // Two answer files for the same cases are two trials; a missing case is listed.
  const after = grade(cases, trialsFrom([{ c1: 'alpha', c2: 'beta', c3: 'beta', c4: 'beta', c5: 'none' }, { c1: 'alpha', c2: 'alpha', c3: 'none' }]));
  assert.equal(after.perSkill.alpha.hits, 1.5);
  assert.deepEqual(after.missing, ['c6']);
  const cmp = compareGrades(before, after);
  assert.deepEqual(cmp.dropped.map((d) => [d.skill, d.before, d.after]), [['alpha', 2, 1.5]]);
  assert.ok(cmp.broke.some((w) => w.id === 'c2'));
});

test('cli: grade and compare a fake answers file over the real cases; prompt writes to the work folder', () => {
  const work = tmp('zf-route-work-');
  const env = { ...process.env, ZF_WORK_DIR: work };
  const cases = loadCases();
  const perfect = Object.fromEntries(cases.map((c) => [c.id, c.expect]));
  const lazy = Object.fromEntries(cases.map((c) => [c.id, 'none']));
  const a = write(work, 'answers/perfect.json', JSON.stringify(perfect));
  const b = write(work, 'answers/lazy.json', '```json\n' + JSON.stringify(lazy) + '\n```');
  const g = spawnSync(process.execPath, [ROUTE, 'grade', '--answers', a, '--json'], { encoding: 'utf8', env });
  assert.equal(g.status, 0, g.stderr);
  const graded = JSON.parse(g.stdout);
  assert.equal(graded.overall.rate, 1);
  assert.equal(Object.keys(graded.perSkill).length, skillNames().length, 'every skill and stack pack is graded');
  const c = spawnSync(process.execPath, [ROUTE, 'compare', '--before', a, '--after', b], { encoding: 'utf8', env });
  assert.equal(c.status, 0, c.stderr);
  assert.match(c.stdout, /Skills whose hits dropped: .*reviewing 3\/3 -> 0\/3/);

  const repo = skillRepo();
  const p = spawnSync(process.execPath, [ROUTE, 'prompt', '--repo', repo, '--ref', 'HEAD', '--batch', 'all/4'], { encoding: 'utf8', env });
  assert.equal(p.status, 0, p.stderr);
  const dir = path.join(work, 'routing', fs.readFileSync(path.join(work, 'routing', 'LATEST'), 'utf8').trim());
  assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith('prompt-HEAD-seed1-batch')).length, 4);
  const q = spawnSync(process.execPath, [ROUTE, 'prompt', '--repo', repo, '--ref', 'WORKTREE', '--batch', '2/4', '--round', 'latest'], { encoding: 'utf8', env });
  assert.equal(q.status, 0, q.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'prompt-WORKTREE-seed1-batch2of4.md')), 'the second ref joins the same round');
  assert.throws(() => outDir(undefined, 'latest', tmp('zf-route-empty-')), /No routing round yet/);
});

test('cases.json: every skill and stack pack has three should-trigger cases, ids give nothing away', () => {
  const cases = loadCases();
  const names = skillNames();
  const known = new Set([...names, 'none']);
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length, 'unique ids');
  for (const c of cases) {
    assert.ok(known.has(c.expect), `${c.id}: unknown skill ${c.expect}`);
    assert.match(c.id, /^c\d{3}$/);
    assert.ok(['en', 'pt'].includes(c.lang) && ['direct', 'indirect', 'near-miss', 'none'].includes(c.kind) && typeof c.heldOut === 'boolean', c.id);
    assert.equal(c.kind === 'none', c.expect === 'none', c.id);
  }
  for (const n of names) {
    const own = cases.filter((c) => c.expect === n && c.kind !== 'near-miss');
    assert.equal(own.length, 3, n);
    assert.ok(own.some((c) => c.lang === 'pt'), `${n}: one case in Portuguese`);
  }
  // Every case is one of a skill's three own, a near miss or none; the last two are kept, whatever the skill count.
  const nearMiss = cases.filter((c) => c.kind === 'near-miss').length;
  const none = cases.filter((c) => c.kind === 'none').length;
  assert.equal(cases.filter((c) => c.kind === 'direct' || c.kind === 'indirect').length, 3 * names.length);
  assert.equal(nearMiss + none, cases.length - 3 * names.length);
  assert.ok(nearMiss >= 10 && none >= 10, `near misses ${nearMiss}, none ${none}: at least 10 of each`);
  const held = cases.filter((c) => c.heldOut).length / cases.length;
  assert.ok(held > 0.15 && held < 0.25, `held out share ${held}`);
});
