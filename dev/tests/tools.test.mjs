import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp, PLUGIN } from './helpers.mjs';
import { storyUrls, resolveBase } from '../../scripts/ui/capture.mjs';
import { flattenTokens } from '../../scripts/ui/compare-tokens.mjs';
import { analyze } from '../../scripts/friction/find-repeated-work.mjs';

test('lint-skill passes every skill and agent of the plugin', () => {
  const r = run('friction/lint-skill.mjs', { args: [path.join(PLUGIN, 'skills'), path.join(PLUGIN, 'agents'), '--json'] });
  const errors = r.json.filter((i) => i.level === 'error');
  assert.deepEqual(errors, []);
  assert.equal(r.code, 0);
});

test('lint-skill catches the authoring mistakes', () => {
  const dir = tmp();
  write(dir, 'skills/spec-writer/SKILL.md', `---\nname: spec-writer\ndescription: You write specs.\n---\n\nYou MUST do this.\nSee [x](references/missing.md).\n${'line\n'.repeat(510)}`);
  write(dir, 'skills/spec-writer/references/long.md', 'x\n'.repeat(120));
  const r = run('friction/lint-skill.mjs', { args: [path.join(dir, 'skills'), '--json'] });
  assert.equal(r.code, 1);
  const msgs = r.json.map((i) => i.msg).join('\n');
  for (const rx of [/Not for/, /all-caps MUST/, /broken link/, /lines \(keep under 500/, /no table of contents/, /not linked from SKILL.md/]) assert.match(msgs, rx);
});

test('lint-skill suggests a gerund name but accepts a noun phrase or imperative; a bad format is an error', () => {
  const dir = tmp();
  const body = (name) => `---\nname: ${name}\ndescription: Writes specs. Not for reviews.\n---\n\nBody.\n`;
  write(dir, 'skills/spec-writing/SKILL.md', body('spec-writing'));
  write(dir, 'skills/write-specs/SKILL.md', body('write-specs'));
  write(dir, 'skills/Spec_Writer/SKILL.md', body('Spec_Writer'));
  const r = run('friction/lint-skill.mjs', { args: [path.join(dir, 'skills'), '--json'] });
  const of = (n) => r.json.filter((i) => i.file.includes(`${path.sep}${n}${path.sep}`));
  assert.deepEqual(of('spec-writing').map((i) => i.level), ['warning']);
  assert.match(of('write-specs')[0].msg, /gerund such as writing-specs is suggested/);
  assert.ok(of('Spec_Writer').some((i) => i.level === 'error' && /lowercase letters, digits and hyphens/.test(i.msg)));
});

test('find-repeated-work counts repeated commands and questions across sessions', () => {
  const dir = tmp();
  const line = (cmd) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: cmd } }] } });
  const ask = (t) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: t }] } });
  write(dir, 's1.jsonl', [line('npx nx affected -t lint --base=main'), line('npx nx affected -t lint --base=main'), ask('Which radius should the select use, 4 or 6?')].join('\n'));
  write(dir, 's2.jsonl', [line('npx nx affected -t lint --base=main'), 'not json', ask('Which radius should the select use, 4 or 6?'), ask('Which radius should the select use, 4 or 6?')].join('\n'));
  const r = analyze(fs.readdirSync(dir).map((f) => path.join(dir, f)), 3);
  assert.equal(r.commands[0].count, 3); assert.equal(r.commands[0].sessions, 2);
  assert.equal(r.questions[0].count, 3);
});

test('capture builds Storybook links and exits 3 without Playwright', () => {
  assert.deepEqual(storyUrls('http://localhost:6110/', 'components-button--complete'), {
    iframe: 'http://localhost:6110/iframe.html?id=components-button--complete&viewMode=story',
    link: 'http://localhost:6110/?path=/story/components-button--complete',
  });
  assert.equal(resolveBase('', 6110), 'http://localhost:6110');
  const root = repo({ ui: { storybookUrl: 'http://localhost:{port}' } });
  const r = run('ui/capture.mjs', { args: ['--story', 'components-button--complete'], cwd: root, env: { NODE_PATH: '' } });
  if (r.code === 3) assert.match(r.stderr, /Playwright is not installed[\s\S]*localhost:6100\/\?path=\/story\/components-button--complete/);
  else assert.notEqual(r.code, 2);
});

test('compare-tokens finds missing tokens, wrong values and raw colors, and skips accepted divergences', () => {
  const root = repo({ designSystem: { tokensFile: 'tokens.json', styleGlobs: ['src/**/*.scss'] } });
  write(root, 'tokens.json', JSON.stringify({ color: { primary: { $value: '#0055FF' }, danger: { $value: '#D00' } }, space: { sm: { $value: '4px' } } }));
  write(root, 'src/theme.scss', ':root {\n  --color-primary: #0055ff;\n  --space-sm: 6px;\n}\n');
  write(root, 'src/button.scss', '.b { color: var(--color-primary); border: 1px solid #ccc; background: var(--color-brand); }\n');
  const r = run('ui/compare-tokens.mjs', { args: ['--json'], cwd: root });
  const kinds = r.json.findings.map((f) => `${f.kind}:${f.token || f.value}`).sort();
  assert.deepEqual(kinds, ['different-value:space-sm', 'missing:color-danger', 'raw-color:#ccc', 'unknown-var:color-brand']);
  write(root, 'docs/specs/foundations/spacing.md', '# Espaçamento\n\n## Divergências do DS\n\n| O que difere | Por quê | Desde |\n|---|---|---|\n| space-sm é 6px | densidade do produto | 2026-11-01 |\n');
  write(root, 'docs/specs/components/button/spec.md', '# Button\n\n## DS divergences\n\n| What differs | Why | Since |\n|---|---|---|\n| #ccc border on button | legacy | 2026-01-01 |\n| color-danger not used | no destructive buttons | 2026-01-01 |\n');
  const r2 = run('ui/compare-tokens.mjs', { args: ['--json'], cwd: root });
  assert.deepEqual(r2.json.findings.map((f) => f.kind), ['unknown-var']);
  assert.equal(r2.code, 1);
  assert.deepEqual(flattenTokens({ a: { b: '1px', c: { value: 2 } } }), { 'a-b': '1px', 'a-c': '2' });
});

test('evidence collect copies files and indexes them', () => {
  const root = repo({});
  const shot = write(root, 'tmp/after.png', 'png');
  const r = run('evidence/collect.mjs', { args: ['DLV-3', shot, '--note', 'after', '--json'], cwd: root });
  assert.deepEqual(r.json.copied, ['.zero-friction/deliveries/DLV-3/evidence/after.png'], 'by default evidence lives in the delivery folder');
  assert.equal(r.json.kept, false);
  assert.match(fs.readFileSync(path.join(root, '.zero-friction/deliveries/DLV-3/evidence/index.md'), 'utf8'), /!\[after.png\]\(after.png\) — after/);
  const kept = repo({ paths: { evidence: 'docs/evidence' } });
  const r2 = run('evidence/collect.mjs', { args: ['DLV-3', write(kept, 'tmp/a.png', 'png'), '--json'], cwd: kept });
  assert.deepEqual(r2.json.copied, ['docs/evidence/DLV-3/a.png']);
  assert.equal(r2.json.kept, true, 'a path outside the deliveries folder keeps the evidence');
});

test('lint-skill reads files with Windows line endings', () => {
  const dir = path.join(tmp(), 'skills', 'checking-crlf'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\r\nname: checking-crlf\r\ndescription: Checks a file with CRLF endings. Use when testing. Not for anything else.\r\n---\r\n\r\n# Checking\r\n\r\nBody.\r\n');
  const r = run('friction/lint-skill.mjs', { args: [dir, '--json'] });
  assert.deepEqual(r.json.filter((i) => i.level === 'error'), []);
});
