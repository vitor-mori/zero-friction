import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp, git } from './helpers.mjs';
import { examplesOf, nearMissesOf, parseTrace, triggered } from '../../scripts/evals/skill-evals.mjs';

const SKILL = `---
name: using-acme-button
description: Explains how to use the Acme button in screens. Use when the person asks to add or change a button. Not for reviewing a diff (reviewing), writing stories (writing-stories), or checking the design system.
---

# Using the Acme button

Body.

## Examples

1. **"Add a primary button to the login form."** Acceptance: uses the acme-button element with variant primary.
2. **"Make the cancel button secondary."** Acceptance: changes only the variant attribute.

## Maintenance

- x
`;

// A stand-in for claude -p: loads the skill when the prompt talks about a button, and writes a file.
const FAKE = `#!/usr/bin/env node
const p = process.argv[process.argv.indexOf('-p') + 1];
const out = (o) => console.log(JSON.stringify(o));
out({ type: 'system', subtype: 'init' });
const loads = /button/i.test(p) && !process.env.NO_SKILL && require('fs').existsSync('.claude/skills/using-acme-button/SKILL.md');
if (loads) out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'using-acme-button' } }] } });
require('fs').writeFileSync('done.txt', 'x');
out({ type: 'result', subtype: 'success', is_error: false, result: loads ? 'Used <acme-button variant="primary">.' : 'Done.', total_cost_usd: 0.01, num_turns: 2, usage: { input_tokens: 100, output_tokens: 20 } });
`;

test('cases come from the Examples and the "Not for" list', () => {
  const ex = examplesOf(SKILL);
  assert.deepEqual(ex.map((e) => e.request), ['Add a primary button to the login form.', 'Make the cancel button secondary.']);
  assert.match(ex[0].acceptance, /variant primary/);
  assert.deepEqual(nearMissesOf('Does X. Not for reviewing a diff (reviewing), writing stories (writing-stories), or checking the design system.'), ['reviewing a diff (reviewing)', 'writing stories (writing-stories)', 'checking the design system']);
});

test('the skill counts as loaded through the Skill tool or a read of its SKILL.md', () => {
  const t = parseTrace([JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'C:\\r\\.claude\\skills\\x\\SKILL.md' } }] } }), JSON.stringify({ type: 'result', result: 'ok', usage: { input_tokens: 5, output_tokens: 1 } })].join('\n'));
  assert.ok(triggered(t, 'x')); assert.ok(!triggered(t, 'y'));
  assert.equal(t.tokens, 6);
});

test('init, run against no skill, and compare: trigger rate, quiet near misses and graders', () => {
  const root = repo({ version: 1 });
  write(root, '.claude/skills/using-acme-button/SKILL.md', SKILL);
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'skill');
  const bin = write(tmp('zf-bin-'), 'claude', FAKE); fs.chmodSync(bin, 0o755);
  const env = { ZF_WORK_DIR: tmp('zf-work-'), ZF_CLAUDE_BIN: bin };
  const i = run('evals/skill-evals.mjs', { cwd: root, env, args: ['init', 'using-acme-button'] });
  assert.equal(i.code, 0, i.stderr);
  assert.match(i.stdout, /example-1, example-2, near-miss-1, near-miss-2, near-miss-3, held-out-1/);
  assert.match(i.stdout, /Write the request in: held-out-1, near-miss-1/);
  const blocked = run('evals/skill-evals.mjs', { cwd: root, env, args: ['run', 'using-acme-button', '--model', 'claude-haiku-5-5'] });
  assert.equal(blocked.code, 1); assert.match(blocked.stderr, /Write these cases first/);

  const cases = path.join(root, 'evals/skills/using-acme-button/cases');
  write(cases, 'near-miss-1/prompt.md', '---\ntags: [near-miss]\n---\nReview my last diff for bugs.\n');
  write(cases, 'example-1/graders/file.md', '---\ntype: file_exists\npath: done.txt\n---\n');
  write(cases, 'example-1/graders/answer.md', '---\ntype: regex\npattern: acme-button\n---\n');
  const r = run('evals/skill-evals.mjs', { cwd: root, env, args: ['run', 'using-acme-button', '--model', 'claude-haiku-5-5', '--cases', 'example-1,example-2,near-miss-1', '--runs', '2', '--baseline', 'none'] });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /candidate: triggers 100% of trigger cases, stays quiet on 100% of near misses/);
  assert.match(r.stdout, /baseline: triggers 0% of trigger cases/);
  assert.match(r.stdout, /acceptance skipped/, 'llm graders wait for --judge-model');
  assert.equal(git(root, 'worktree', 'list').split('\n').length, 1, 'workspaces removed');
  const names = /compare: skill-evals\.mjs compare (\S+) (\S+)/.exec(r.stdout);
  const cmp = run('evals/skill-evals.mjs', { cwd: root, env, args: ['compare', names[1], names[2], '--skill', 'using-acme-button', '--json'] });
  assert.equal(cmp.json.trigger.candidate, 1);
  assert.equal(cmp.json.trigger.baseline, 0);
  assert.ok(cmp.json.ci.diff > 0);
});
