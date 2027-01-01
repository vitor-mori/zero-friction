// A turn ends only on what needs the person. A review session fixed its findings, then stopped with the new review,
// evidence, manual test and full check listed as "still missing before the PR"; the exit gate's notes then asked for
// "one line about it", and asked "Acabou?" it asked leave to do the work. These tests hold the pieces that changed:
// ready.mjs splits what is missing by owner, the exit gate repeats its note while the session's own items are left
// (and lets a turn that ends on a real question through), the notes close with "go on", and the base rules say it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, PLUGIN, DATA } from './helpers.mjs';

process.env.CLAUDE_PLUGIN_DATA = DATA;
const { recordWrite } = await import('../../scripts/lib/session-work.mjs');
const { writeState, normalizeInput } = await import('../../scripts/lib/hookio.mjs');
const { endsAsking, ownWork, running } = await import('../../hooks/exit-gate/notes/ready.mjs');
const { byOwner, describeReadiness } = await import('../../scripts/delivery/ready.mjs');

const PLAN = (items, extra = '') => `# d1 Editor\n\nSpecs: none\nReason: r\n\n## Blocks\n\n### main\n${items}\n${extra}\n## State (updated at every stop)\n\nSummary: s\nPending decisions: none\nNext step: n\n`;
const sid = (n) => `turn-${n}-${process.pid}-${Date.now()}`;

// A delivery with one open plan item (the agent's) and, optionally, a pending decision (the person's).
function delivery({ pending = false, maxGateAttempts } = {}) {
  const root = repo({ commands: { affectedChecks: [] }, files: { unitTests: false }, ...(maxGateAttempts ? { maxGateAttempts } : {}) });
  git(root, 'checkout', '-q', '-b', 'd1');
  write(root, '.zero-friction/deliveries/d1/plan.md', PLAN('- [ ] a (check: x)'));
  write(root, '.zero-friction/deliveries/d1/main.md', `# Block: main\n\nStatus: ${pending ? 'needs-decision' : 'done'}\nPending decisions: ${pending ? 'radius 4 or 6?' : 'none'}\n`);
  write(root, 'docs/note.md', '# n\n');
  return root;
}

test('ready.mjs marks each missing item with its owner and offers no "report as not ready" for the agent\'s', () => {
  const root = delivery({ pending: true });
  const r = run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] });
  assert.equal(r.code, 1);
  const owners = Object.fromEntries(r.json.items.map((i) => [`${i.kind}: ${i.what.split(':')[0]}`, i.owner]));
  assert.equal(owners['plan: 1 of 1 item(s) still open'], 'agent');
  assert.equal(owners['review: no final review recorded'], 'agent');
  assert.equal(owners['plan: 1 pending decision(s)'], 'person');
  assert.equal(owners['plan: block(s) waiting on the person'], 'person');
  for (const i of r.json.items.filter((x) => x.owner === 'agent')) assert.doesNotMatch(i.fix, /not ready/, i.fix);
  const text = run('delivery/ready.mjs', { cwd: root, args: ['d1'] }).stdout;
  assert.match(text, /Yours, do them now[\s\S]*review: no final review[\s\S]*Needs the person[\s\S]*pending decision/);
  assert.doesNotMatch(text, /Do these, or report it as not ready/);
});

test('ready.mjs: the manual test hint starts the servers with serve.mjs and leaves them running', () => {
  const root = repo({ commands: { affectedChecks: [], fullCheck: [] }, files: { unitFolders: false, unitTests: false }, ui: { storybookUrl: 'http://localhost:{port}' }, evidence: { visualChangeGlobs: ['**/*.scss'] } });
  git(root, 'checkout', '-q', '-b', 'v');
  write(root, '.zero-friction/deliveries/d1/plan.md', PLAN('- [x] a (check: x)'));
  write(root, 'src/a.scss', '.a { gap: 16px; }\n');
  write(root, 'src/b/b.scss', '.b { gap: 8px; }\n'); // two components: one alone asks no list
  const r = run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] });
  const manual = r.json.items.find((i) => i.kind === 'manual test');
  assert.equal(manual.owner, 'agent');
  assert.match(manual.fix, /scripts\/ui\/serve\.mjs"` and leave them running/);
  assert.match(manual.fix, /starts with their URLs/);
});

test('describeReadiness with only the person\'s items says the delivery is reported as not ready with them', () => {
  const r = { id: 'x', ready: false, items: [{ status: 'missing', kind: 'decision', what: 'break', fix: 'ask', owner: 'person' }] };
  assert.equal(byOwner(r).agent.length, 0);
  assert.match(describeReadiness(r), /Needs the person \(ask them in one round; the delivery is reported as not ready only with these\)/);
  assert.doesNotMatch(describeReadiness(r), /Yours/);
});

test('exit gate: the ready note comes back while the session works and its owed items are left, up to maxGateAttempts', () => {
  const root = delivery({ maxGateAttempts: 2 });
  const session = sid('repeat');
  recordWrite(session, null, [path.join(root, 'docs/note.md')]);
  const input = { cwd: root, session_id: session, hook_event_name: 'Stop', last_assistant_message: 'Corrigi os achados. Antes do PR ainda faltam a nova revisão e o teste manual.' };
  const first = run('hooks/exit-gate.mjs', { input });
  assert.match(first.json?.reason || '', /Delivery d1 is not ready yet \(note 1 of 2/);
  assert.match(first.json.reason, /Yours, owed by the work done here[^\n]*\n- review: no final review/);
  assert.match(first.json.reason, /The delivery's plan, as context[^\n]*\n- plan: 1 of 1 item/);
  assert.match(first.json.reason, /Do the first group now, in this turn/);
  assert.match(first.json.reason, /ready\.mjs" blocked d1 "<kind>" --why/);
  assert.doesNotMatch(first.json.reason, /end with one line|no-video/);
  write(root, 'docs/note.md', '# n\n\nmore\n');
  assert.match(run('hooks/exit-gate.mjs', { input }).json?.reason || '', /note 2 of 2/, 'repeats while the session acts and the work is left');
  write(root, 'docs/note.md', '# n\n\nmore again\n');
  assert.equal(run('hooks/exit-gate.mjs', { input }).stdout, '', 'bounded by maxGateAttempts');
});

test('exit gate: with nothing changed since the ready note (told to stop, cannot act), the turn goes through', () => {
  const root = delivery();
  const session = sid('stop');
  recordWrite(session, null, [path.join(root, 'docs/note.md')]);
  const input = { cwd: root, session_id: session, hook_event_name: 'Stop', last_assistant_message: 'Ok, parei aqui como pediu.' };
  assert.match(run('hooks/exit-gate.mjs', { input }).json?.reason || '', /note 1 of 3[\s\S]*asked you to stop or pause, or asked only a question or a review, say so and end the turn/);
  assert.equal(run('hooks/exit-gate.mjs', { input }).stdout, '', 'same tree, same items: through');
  assert.equal(run('hooks/exit-gate.mjs', { input }).stdout, '');
  // Asking leave again for the same work still counts.
  const leave = run('hooks/exit-gate.mjs', { input: { ...input, last_assistant_message: 'Quer que eu faça a revisão?' } });
  assert.match(leave.json?.reason || '', /note 2 of 3[\s\S]*not a question/);
});

test('exit gate: plan items of the delivery are context, shown once; only what the work owes repeats', () => {
  const root = repo({ commands: { affectedChecks: [], fullCheck: [] }, files: { unitTests: false } });
  git(root, 'checkout', '-q', '-b', 'd1');
  write(root, '.zero-friction/deliveries/d1/plan.md', `${PLAN('- [ ] a (check: x)\n- [ ] b (check: y)')}Reviewed: 2999-01-01T00:00:00Z by reviewer\n`);
  write(root, '.zero-friction/deliveries/d1/main.md', '# Block: main\n\nStatus: implementing\nPending decisions: none\n');
  write(root, 'docs/note.md', '# n\n');
  const session = sid('small');
  recordWrite(session, null, [path.join(root, 'docs/note.md')]);
  const input = { cwd: root, session_id: session, hook_event_name: 'Stop', last_assistant_message: 'Corrigi o typo no README.' };
  const first = run('hooks/exit-gate.mjs', { input });
  assert.match(first.json?.reason || '', /this note shows once per delivery[\s\S]*The delivery's plan, as context[\s\S]*2 of 2 item\(s\) still open[\s\S]*block\(s\) not done/);
  assert.doesNotMatch(first.json.reason, /Yours, owed|Do the first group now/);
  write(root, 'docs/note.md', '# n\n\nfixed\n');
  assert.equal(run('hooks/exit-gate.mjs', { input }).stdout, '', 'the plan alone does not repeat');
});

test('exit gate: a turn that ends on a real question is let through and not counted; asking leave is not a question', () => {
  const root = delivery();
  const session = sid('ask');
  recordWrite(session, null, [path.join(root, 'docs/note.md')]);
  const base = { cwd: root, session_id: session, hook_event_name: 'Stop' };
  assert.equal(run('hooks/exit-gate.mjs', { input: { ...base, last_assistant_message: 'Fiz a revisão.\n\n1. O raio do select fica em 4 ou 6 px? Recomendo 4.' } }).stdout, '');
  assert.equal(run('hooks/exit-gate.mjs', { input: { ...base, last_assistant_message: 'Corrigi tudo.\n\nQuer que eu remova o export `old`? Quebra 3 apps consumidores.' } }).stdout, '', 'a break is a real question');
  assert.equal(run('hooks/exit-gate.mjs', { input: { ...base, last_assistant_message: 'Resumo.\n\n1. Raio 4 ou 6? Recomendo 4.\n\nAguardo sua resposta.' } }).stdout, '', 'a short closing line after the question');
  const leave = run('hooks/exit-gate.mjs', { input: { ...base, last_assistant_message: 'Faltam 5 passos.\n\nQuer que eu faça agora os itens 1 a 4, sem commit nem push?' } });
  assert.match(leave.json?.reason || '', /note 1 of 3/, 'the questions did not use up a note');
  assert.match(leave.json.reason, /asks leave for work of your own that the request already covers[\s\S]*not a question[\s\S]*commit, push, PR, merge, a break or a cost is the person's call/);
});

test('exit gate: the ready note shows once with only the person\'s items or while agents run; another session\'s delivery holds no stop', () => {
  const person = repo({ commands: { affectedChecks: [], fullCheck: [] }, files: { unitTests: false } });
  git(person, 'checkout', '-q', '-b', 'd1');
  write(person, '.zero-friction/deliveries/d1/plan.md', `${PLAN('- [x] a (check: x)')}Reviewed: 2999-01-01T00:00:00Z by reviewer\n`);
  write(person, '.zero-friction/deliveries/d1/main.md', '# Block: main\n\nStatus: done\nPublic API changed: yes, removes `old`\nPending decisions: none\n');
  write(person, 'docs/note.md', '# n\n');
  let s = sid('person');
  recordWrite(s, null, [path.join(person, 'docs/note.md')]);
  let input = { cwd: person, session_id: s, hook_event_name: 'Stop' };
  const first = run('hooks/exit-gate.mjs', { input });
  assert.match(first.json?.reason || '', /this note shows once per delivery[\s\S]*Needs the person[\s\S]*public API/);
  assert.match(first.json.reason, /Only the person can close their items/);
  write(person, 'docs/note.md', '# n\n\nmore\n');
  assert.equal(run('hooks/exit-gate.mjs', { input }).stdout, '');

  // A session that changed nothing here gets no ready note: the delivery is not its work (one line of context only
  // beside a note that holds the stop anyway).
  const other = delivery();
  input = { cwd: other, session_id: sid('other'), hook_event_name: 'Stop' };
  assert.equal(run('hooks/exit-gate.mjs', { input }).stdout, '', 'not this session\'s work: no stop');

  s = sid('bg');
  recordWrite(s, null, [path.join(other, 'docs/note.md')]);
  input = { cwd: other, session_id: s, hook_event_name: 'Stop', background_tasks: [{ id: 't', type: 'subagent', agent_type: 'zero-friction:reviewer', status: 'running', description: 'review' }] };
  assert.match(run('hooks/exit-gate.mjs', { input }).json?.reason || '', /still running in the background/);
  write(other, 'docs/note.md', '# n\n\nmore again\n');
  assert.equal(run('hooks/exit-gate.mjs', { input }).stdout, '', 'waiting on background work: once');

  // A shell left running (a server for the person's review) is not work that returns.
  s = sid('shell');
  recordWrite(s, null, [path.join(other, 'docs/note.md')]);
  input = { cwd: other, session_id: s, hook_event_name: 'Stop', background_tasks: [{ id: 't', type: 'shell', status: 'running', description: 'storybook', command: 'pnpm storybook' }] };
  assert.match(run('hooks/exit-gate.mjs', { input }).json?.reason || '', /note 1 of 3[\s\S]*Do the first group now/);
});

test('running() counts agents and workflows, not shells or monitors', () => {
  assert.equal(running([{ type: 'shell', status: 'running' }, { type: 'monitor', status: 'running' }]), false);
  assert.equal(running([{ type: 'subagent', status: 'running' }]), true);
  assert.equal(running([{ type: 'workflow', status: 'running', name: 'run-delivery' }]), true);
  assert.equal(running([{ type: 'workflow', status: 'completed' }]), false);
  assert.equal(running(undefined), false);
});

test('ownWork: HEAD is compared only in the checkout the session started in, and writes count only here', () => {
  const root = delivery();
  const elsewhere = repo({});
  const a = sid('own-a');
  // Started in another checkout whose HEAD differs: not this session's work here.
  writeState('session-start', a, { head: git(elsewhere, 'rev-parse', 'HEAD'), root: elsewhere, at: new Date().toISOString() });
  assert.equal(ownWork({ session_id: a }, root), false);
  // An agent's writes in the other checkout do not count here; one here does.
  recordWrite(a, 'agent-1', [path.join(elsewhere, 'README.md')]);
  assert.equal(ownWork({ session_id: a }, root), false);
  recordWrite(a, 'agent-2', [path.join(root, 'docs/note.md')]);
  assert.equal(ownWork({ session_id: a }, root), true);
  // Started here and HEAD moved: its work.
  const b = sid('own-b');
  writeState('session-start', b, { head: git(root, 'rev-parse', 'HEAD'), root, at: new Date().toISOString() });
  assert.equal(ownWork({ session_id: b }, root), false);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'x');
  assert.equal(ownWork({ session_id: b }, root), true);
});

test('endsAsking tells a question from asking leave and from a statement', () => {
  assert.equal(endsAsking('Pronto. Tudo passou.'), null);
  assert.equal(endsAsking(''), null);
  assert.equal(endsAsking('1. Raio 4 ou 6? Recomendo 4.\n2. Remover `border` quebra 3 apps. Pode remover?'), 'question');
  assert.equal(endsAsking('Quer que eu faça agora os itens 1 a 4, sem commit nem push?'), 'leave');
  assert.equal(endsAsking('Feito.\n\n**Posso seguir com o teste manual?**'), 'leave');
  assert.equal(endsAsking('Faço a revisão?'), 'leave');
  assert.equal(endsAsking('Done. Want me to run the full check?'), 'leave');
  assert.equal(endsAsking('Should I go on with the evidence?'), 'leave');
  assert.equal(endsAsking('Want me to run the accessibility check?'), 'leave', 'accessibility is not access');
  assert.equal(endsAsking('Which token should the chip use, primary or neutral?'), 'question');
  assert.equal(endsAsking('1. Raio 4 ou 6? Recomendo 4.\n2. Quer que eu rode o e2e completo?'), 'question', 'a real question among them');
  assert.equal(endsAsking('Algo?\n\nTudo pronto. Corrigi o select, revisei o chat, rodei a checagem completa e gravei a evidência de cada story que mudou, com o vídeo do fluxo novo do select.'), null, 'a long last paragraph counts alone');
});

test('endsAsking: a choice, a step past the request or work not of the agent\'s kinds is a real question', () => {
  for (const q of [
    'Quer que eu use a opção A ou B?', 'Você prefere que eu use a opção A ou B?', 'Want me to keep the old API or remove it?',
    'Quer que eu remova o export `old`?', 'Posso fazer o push?', 'Sigo com o merge?', 'Posso abrir o PR?', 'Should I open the PR?',
    'Quer que eu faça a remoção do teste?', 'Quer que eu crie o token com acesso de escrita?', 'Sigo?', 'Como faço o teste?',
  ]) assert.equal(endsAsking(q), 'question', q);
});

test('endsAsking: a short closing line hands over to the paragraph before; links and inline code ask nothing', () => {
  assert.equal(endsAsking('Resumo.\n\n1. Raio 4 ou 6? Recomendo 4.\n\nAguardo sua resposta.'), 'question');
  assert.equal(endsAsking('Faltam a revisão.\n\nQuer que eu rode a revisão agora?\n\nAguardo.'), 'leave');
  assert.equal(endsAsking('Faltam a revisão e a evidência.\n\nTeste manual: http://localhost:6106/?path=/story/select--free-text'), null);
  assert.equal(endsAsking('Abra http://localhost:4200/?tab=1 e confira.'), null);
  assert.equal(endsAsking('Rodei `a?b`. Tudo certo.'), null);
  assert.equal(endsAsking('| # | Pergunta |\n|---|---|\n| 1 | Raio 4 ou 6? |'), 'question');
});

test('ready.mjs blocked moves the agent\'s items of a kind to the person, with the reason; --clear undoes it', () => {
  const root = delivery();
  const plan = path.join(root, '.zero-friction/deliveries/d1/plan.md');
  assert.equal(run('delivery/ready.mjs', { cwd: root, args: ['blocked', 'd1', 'review'] }).code, 1, '--why is required');
  assert.equal(run('delivery/ready.mjs', { cwd: root, args: ['blocked', 'd1', 'nonsense', '--why', 'x'] }).code, 1, 'a known kind');
  const set = run('delivery/ready.mjs', { cwd: root, args: ['blocked', 'd1', 'review', '--why', 'no reviewer agent in this client'] });
  assert.equal(set.code, 0, set.stderr);
  assert.match(fs.readFileSync(plan, 'utf8'), /^Blocked here: review: no reviewer agent in this client \(\d{4}-\d{2}-\d{2}\)$/m);
  const r = run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] }).json;
  const review = r.items.find((i) => i.kind === 'review');
  assert.equal(review.owner, 'person');
  assert.match(review.what, /cannot be done here: no reviewer agent in this client/);
  assert.equal(r.items.find((i) => i.kind === 'plan').owner, 'agent', 'other kinds stay the agent\'s');
  // merge-block-states keeps the line.
  assert.equal(run('delivery/merge-block-states.mjs', { cwd: root, args: ['d1'] }).code, 0);
  assert.match(fs.readFileSync(plan, 'utf8'), /^Blocked here: review:/m);
  assert.equal(run('delivery/ready.mjs', { cwd: root, args: ['blocked', 'd1', 'review', '--clear'] }).code, 0);
  assert.doesNotMatch(fs.readFileSync(plan, 'utf8'), /Blocked here/);
  assert.equal(run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] }).json.items.find((i) => i.kind === 'review').owner, 'agent');
});

test('exit gate: a visual change missing its video gets no-video.md as the way out in the ready note', () => {
  const root = repo({ commands: { affectedChecks: [], fullCheck: [] }, files: { unitFolders: false, unitTests: false }, ui: { storybookUrl: 'http://localhost:{port}' }, evidence: { visualChangeGlobs: ['**/*.scss'] } });
  git(root, 'checkout', '-q', '-b', 'v');
  write(root, '.zero-friction/deliveries/d1/plan.md', `${PLAN('- [x] a (check: x)')}Reviewed: 2999-01-01T00:00:00Z by reviewer\n\n## Manual test\n\n1. open it\n`);
  write(root, 'src/a.scss', '.a { gap: 16px; }\n');
  write(root, 'src/b/b.scss', '.b { gap: 8px; }\n'); // two components: one alone owes one screenshot and no video
  const session = sid('video');
  recordWrite(session, null, [path.join(root, 'src/a.scss'), path.join(root, 'src/b/b.scss')]);
  // Other notes (the new file's folder) come first, one per stop.
  let note = '';
  for (let i = 0; i < 4 && !/Delivery d1/.test(note); i++) note = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: session, hook_event_name: 'Stop' } }).json?.reason || '';
  assert.match(note, /- evidence: no video, and no no-video\.md saying why/);
  assert.match(note, /only a look\) needs no video: that reason in no-video\.md/);
});

test('full-check.mjs: a check whose only failures are known failures counts as passed and is stamped', () => {
  const root = repo({ commands: { affectedChecks: [], fullCheck: [{ name: 'lint', run: 'node lint.js' }] } });
  write(root, 'lint.js', "console.error('src/old.ts: error TS2322: Type string is not assignable'); process.exit(1);\n");
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'lint');
  assert.equal(run('checks/full-check.mjs', { cwd: root }).code, 1, 'fails before it is accepted');
  const add = run('checks/known-failures.mjs', { cwd: root, args: ['add', '--check', 'node lint.js', '--reason', 'old error, fixed apart'] });
  assert.equal(add.code, 0, add.stderr);
  const r = run('checks/full-check.mjs', { cwd: root });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /known \([0-9a-f]+; accepted, handled apart\) lint/);
  assert.match(r.stdout, /recorded for this tree/);
  assert.equal(run('checks/full-check.mjs', { cwd: root, args: ['status'] }).code, 0);
  // A new error line in the same check still fails.
  write(root, 'lint.js', "console.error('src/old.ts: error TS2322: Type string is not assignable'); console.error('src/new.ts: error TS1005: expected'); process.exit(1);\n");
  git(root, 'commit', '-qam', 'more');
  assert.equal(run('checks/full-check.mjs', { cwd: root }).code, 1);
});

test('normalizeInput: Gemini\'s AfterAgent prompt_response is the last assistant message; Codex\'s Stop already names it', () => {
  const g = normalizeInput({ hook_event_name: 'AfterAgent', prompt: 'p', prompt_response: 'Quer que eu use A ou B?' }, {});
  assert.equal(g.hook_event_name, 'Stop');
  assert.equal(g.last_assistant_message, 'Quer que eu use A ou B?');
  assert.equal(normalizeInput({ hook_event_name: 'AfterAgent', prompt_response: 'x', last_assistant_message: 'y' }, {}).last_assistant_message, 'y');
  const c = normalizeInput({ hook_event_name: 'Stop', turn_id: 't1', last_assistant_message: 'Done.' }, { PLUGIN_ROOT: '/p', PLUGIN_DATA: '/d' });
  assert.equal(c.client, 'codex');
  assert.equal(c.last_assistant_message, 'Done.');
});

test('every exit-gate note closes with "go on", never with "one line about it"', () => {
  const dir = path.join(PLUGIN, 'hooks/exit-gate');
  const files = [...fs.readdirSync(path.join(dir, 'notes')).map((f) => path.join(dir, 'notes', f)), ...fs.readdirSync(dir).filter((f) => f.endsWith('.mjs') && f !== 'closing.mjs').map((f) => path.join(dir, f))];
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /end with one line about it|do not resend your report/i, f);
    assert.doesNotMatch(text, /or report it as not ready with what is still open/i, f);
  }
  assert.match(fs.readFileSync(path.join(dir, 'closing.mjs'), 'utf8'), /go on with the next step[\s\S]*full report[\s\S]*what is left for the person/);
});

test('base rule 7 says work ends in the same turn, and subagents get it too', () => {
  const core = fs.readFileSync(path.join(PLUGIN, 'hooks/core.md'), 'utf8');
  assert.match(core, /7\. \*\*Work asked for ends in the same turn\.\*\*/);
  assert.match(core, /Quer que eu faça 1 a 4\?/);
  assert.match(core, /no "no questions" filler/, 'the old rule 7 is kept');
  assert.match(core, /a review of fixes that changed code/);
  assert.match(core, /asked to stop or pause, or only a question or a review/);
  assert.match(core, /a commit, push, PR, merge, break or cost is/);
  assert.ok(core.length < 6700, `core.md stays short: ${core.length}`);
  const ctx = run('hooks/subagent-start.mjs', { input: { hook_event_name: 'SubagentStart', agent_type: 'zero-friction:implementer' } }).json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /Work asked for ends in the same turn/);
  assert.match(ctx, /needs nothing from the person is done before you return/);
});

test('session start: the base rules leave room for a busy project state (four deliveries, siblings, notes)', async () => {
  const { fit, readCore, LIMIT } = await import('../../hooks/session-start.mjs');
  const lines = ['- Open deliveries (read plan.md and the block files in .zero-friction/deliveries/<id>/ before continuing one):',
    ...Array.from({ length: 4 }, (_, i) => `  - DEV-100${i} Editor de formulários: revisão do chat, shell e select com texto livre · 12/20 items · 1d since last change · 2 pending decision(s)`),
    '- 3 item(s) planned for later in docs/backlog (not open work; backlog.mjs list).',
    '- Other work on ACME-100, not integrated yet (status.mjs lists it again with what this checkout shares). Before editing a file one of them changed, say so in the path line; a shared file (workspace config, a tool\'s tsconfig, a stack skill) gets one owner, and whoever integrates second rebases:',
    ...Array.from({ length: 3 }, (_, i) => `  - wt-${i} (delivery/x${i}): libs/acme-design/src/a.ts, nx.json, tsconfig.base.json, +4`),
    '- Stack skills older than this plugin\'s packs: working-in-nx, using-component-workshops. For their generic part (versions, executors, migrations, commands) read the plugin\'s copy, C:\\Users\\someone\\.claude\\plugins\\cache\\zero-friction\\zero-friction\\0.39.0\\stacks/<pack>/, and trust the installed packages over either copy; the project\'s "This project" section still holds. Offer once `node "C:\\...\\install-stack-skills.mjs" --update` (it keeps "This project").',
    '- 4 note(s) about this project live only on this machine (claude memory). When the work touches them, or the person asks, offer promoting-machine-memory once to move the ones about the project into it.',
    '- Removed 1 finished or leftover clean worktree(s): DEV-1005.', '- Plugin options available to scripts: Jira token (ZF_JIRA_TOKEN). Never print them.'];
  const text = fit(readCore(), lines);
  assert.ok(text.length <= LIMIT);
  assert.doesNotMatch(text, /left out for length/, `${text.length} of ${LIMIT}: the base rules crowd out the project state`);
});
