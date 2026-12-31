// Principle 1 (research before asking, rigid about what is recorded) and principle 5 (no back-and-forth), held by the
// exit gate: a turn that ends asking about names a record already answers stops once with where they are; the same
// check failing the same way on the same file stop after stop says, at the third, to research it and report it as a
// limitation instead of retrying.
import test from 'node:test';
import assert from 'node:assert/strict';
import { repo, write, run, git, DATA } from './helpers.mjs';

process.env.CLAUDE_PLUGIN_DATA = DATA;
const { codeNames, questionsOf, recordedHits } = await import('../../hooks/exit-gate/notes/asked-recorded.mjs');
const { failureKey, firstErrorLine } = await import('../../hooks/exit-gate/same-failure.mjs');
const { findDecided } = await import('../../scripts/docs/decided.mjs');

const sid = (n) => `asked-${n}-${process.pid}-${Date.now()}`;

test('questionsOf keeps the code of each question; codeNames takes backticks, Type.member and paths', () => {
  const msg = 'Fiz a mudança.\n\n1. `Relay.sendKey` deve ser público? Recomendo que sim.\n2. Mudo o `max-width` em src/tree/tree.scss ou no AiKeys.lookup?';
  const qs = questionsOf(msg);
  assert.equal(qs.length, 2);
  assert.match(qs[0], /`Relay\.sendKey`/);
  const names = codeNames(qs.join('\n'));
  for (const n of ['Relay.sendKey', 'sendKey', 'max-width', 'src/tree/tree.scss', 'tree.scss', 'AiKeys.lookup']) assert.ok(names.includes(n), `${n} in ${names}`);
  assert.deepEqual(codeNames('Should the relay send a message?'), [], 'a plain sentence names nothing');
  assert.equal(questionsOf('Use `a ? b : c` here.').length, 0, 'a "?" inside code is no question');
});

test('findDecided stops at maxFiles and budgetMs', () => {
  const root = repo();
  for (let i = 0; i < 5; i++) write(root, `docs/adr/000${i}-x.md`, '# x\n\nRelayKeys is public.\n');
  assert.equal(findDecided(root, ['RelayKeys'], { commits: 0 }).length, 5);
  assert.equal(findDecided(root, ['RelayKeys'], { commits: 0, maxFiles: 2 }).length, 2);
  assert.equal(findDecided(root, ['RelayKeys'], { commits: 0, budgetMs: -1 }).length, 0);
});

test('recordedHits counts decisions and specs the branch did not add, and only Decided or Limits lines of plans', () => {
  const root = repo();
  write(root, 'docs/adr/0046-relay.md', '# Relay\n\n`RelayKeys` is public API.\n');
  write(root, '.zero-friction/deliveries/d1/plan.md', '# d1\n\nPending decisions: is `TreeView.maxWidth` 320?\nDecided: `TreeView.maxWidth` → 320px (Vitor, 2026-12-29)\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'records');
  write(root, 'docs/specs/ui/tree/spec.md', '# tree\n\n`RelayKeys` mentioned in a spec this branch writes.\n');
  const own = ['docs/specs/ui/tree/spec.md'];
  const hits = recordedHits(root, {}, ['RelayKeys', 'TreeView.maxWidth'], { own });
  assert.deepEqual(hits.map((h) => `${h.kind} ${h.file}:${h.line}`).sort(), ['decision docs/adr/0046-relay.md:3', 'delivery .zero-friction/deliveries/d1/plan.md:4']);
  assert.equal(recordedHits(root, {}, ['RelayKeys'], { own, message: 'as decided in 0046-relay.md, ...' }).length, 0, 'a record the message cites is left out');
});

test('exit gate: a turn ending in a question a record answers stops once, then goes through', () => {
  const root = repo({ commands: { affectedChecks: [] }, files: { unitTests: false } });
  write(root, 'docs/adr/0046-relay.md', '# Relay\n\nDecision: `RelayKeys` and `Relay.sendKey` are public API.\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'adr');
  git(root, 'checkout', '-q', '-b', 'work');
  write(root, 'src/a.ts', 'export const a = 1;\n');
  const input = { cwd: root, session_id: sid(1), hook_event_name: 'Stop', last_assistant_message: 'Pronto.\n\n1. `RelayKeys` deve ser público? Recomendo sim.' };
  const first = run('hooks/exit-gate.mjs', { input });
  assert.equal(first.json?.decision, 'block', first.stdout + first.stderr);
  assert.match(first.json.reason, /already in the records[\s\S]*`RelayKeys`: docs\/adr\/0046-relay\.md:3/);
  assert.match(first.json.reason, /drop the question they answer and cite the record/);
  assert.equal(run('hooks/exit-gate.mjs', { input }).stdout, '', 'the same names never stop twice');
  const other = run('hooks/exit-gate.mjs', { input: { ...input, session_id: sid(2), last_assistant_message: 'Pronto. Should `NothingHere` change?' } });
  assert.equal(other.stdout, '', 'names no record holds go through');
  const report = run('hooks/exit-gate.mjs', { input: { ...input, session_id: sid(3), last_assistant_message: 'Done: `RelayKeys` is public, as ADR 0046 says.' } });
  assert.equal(report.stdout, '', 'a report that asks nothing goes through');
});

test('same failure: the key is the command, the file the output names and the first error line', () => {
  assert.equal(firstErrorLine('\n> lint\nsrc/a.ts:3 error no-unused-vars (12ms)\n'), 'src/a.ts:3 error no-unused-vars (#)');
  const a = failureKey({ check: 'lint {files}', output: 'src/b.ts:1 error x (5 ms)', files: ['src/a.ts', 'src/b.ts'] });
  assert.equal(a, failureKey({ check: 'lint {files}', output: 'src/b.ts:1 error x (9 ms)', files: ['src/a.ts', 'src/b.ts'] }), 'timings do not count');
  assert.notEqual(a, failureKey({ check: 'lint {files}', output: 'src/b.ts:2 error y', files: ['src/a.ts', 'src/b.ts'] }));
});

test('exit gate: the third identical failure on a branch asks for research and a limitation; another error starts over', () => {
  const root = repo({ commands: { affectedChecks: ['node tools/check.cjs {files}'] }, maxGateAttempts: 9 });
  write(root, 'tools/check.cjs', "const fs=require('fs'); const bad=process.argv.slice(2).filter(f=>fs.readFileSync(f,'utf8').includes('ERR')); if(bad.length){console.error('error in '+bad.join(',')+': '+fs.readFileSync(bad[0],'utf8').trim());process.exit(1)}");
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'tools');
  git(root, 'checkout', '-q', '-b', 'b1');
  write(root, 'src/c.js', 'ERR one\n');
  const input = (n) => ({ cwd: root, session_id: sid(`f${n}`), hook_event_name: 'Stop' });
  const NOTE = /failed the same way 3 times: research it \(researching\), and if it cannot be fixed here, record it as a limitation in the plan's Limits: line or accept it as a known failure with the person, instead of retrying/;
  assert.doesNotMatch(run('hooks/exit-gate.mjs', { input: input(1) }).json.reason, NOTE);
  assert.doesNotMatch(run('hooks/exit-gate.mjs', { input: input(2) }).json.reason, NOTE, 'across sessions, on the same branch');
  assert.match(run('hooks/exit-gate.mjs', { input: input(3) }).json.reason, NOTE);
  write(root, 'src/c.js', 'ERR two\n');
  assert.doesNotMatch(run('hooks/exit-gate.mjs', { input: input(4) }).json.reason, NOTE, 'a changed error starts over');
  write(root, 'src/c.js', 'fine\n');
  assert.equal(run('hooks/exit-gate.mjs', { input: input(5) }).stdout, '');
  write(root, 'src/c.js', 'ERR two\n');
  assert.doesNotMatch(run('hooks/exit-gate.mjs', { input: input(6) }).json.reason, NOTE, 'a pass resets the count');
});

test('recordedHits: a plain word in backticks matches a decision only where the decision writes it as code too', () => {
  const root = repo({});
  write(root, 'docs/adr/0003-params.md', '# Params\n\n**Os inputs de params são uma diretiva, não uma classe base.**\n');
  write(root, 'docs/adr/0048-cache.md', '# Cache\n\nUm aviso corrige os `inputs` da tarefa.\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'adr');
  assert.deepEqual(recordedHits(root, {}, ['inputs']).map((h) => h.file), ['docs/adr/0048-cache.md']);
});
