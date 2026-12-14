import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, PLUGIN } from './helpers.mjs';

function openspecProject() {
  const root = repo();
  write(root, 'openspec/specs/button/spec.md', '# Button\n\n## Requirements\n- primary and ghost variants\n');
  write(root, 'openspec/specs/select/spec.md', '# Select\n\n- single selection\n');
  write(root, 'openspec/changes/select-search/proposal.md', '# Select search\n\n## Why\nLong lists are hard to scan.\n');
  write(root, 'openspec/changes/select-search/tasks.md', '- [ ] add input\n');
  write(root, 'openspec/changes/archive/2026-03-02-button-ghost/proposal.md', '# Change: Ghost variant\n\n## Why\nMarketing pages need a quiet button.\n');
  write(root, 'openspec/changes/archive/2026-03-02-button-ghost/specs/button/spec.md', '...');
  return root;
}

test('detect-docs finds openspec, mattpocock, speckit and custom folders', () => {
  const root = openspecProject();
  write(root, '.scratch/form-field/spec.md', '# Form field\n');
  write(root, '.scratch/form-field/issues/01-border.md', 'Status: done\n');
  write(root, 'GLOSSARY.md', '# Glossary\n- field: an input\n');
  write(root, 'docs/adr/0001-use-signals.md', '# Use signals\n');
  write(root, '.specify/memory/constitution.md', '# Constitution\n');
  write(root, 'specs/001-login/spec.md', '# Login\n');
  write(root, 'docs/requirements/r1.md', '# R1\n');
  const r = run('docs/detect-docs.mjs', { args: ['--json'], cwd: root });
  const by = Object.fromEntries(r.json.formats.map((f) => [f.format, f]));
  assert.deepEqual(by.openspec.counts, { specs: 2, openChanges: 1, archivedChanges: 1 });
  assert.equal(by.mattpocock.counts.adrs, 1);
  assert.equal(by.mattpocock.counts.specs, 1);
  assert.equal(by.speckit.counts.features, 1);
  assert.deepEqual(by.custom.items.folders, ['docs/requirements']);
});

test('detect-docs reports nothing in an empty project', () => {
  assert.match(run('docs/detect-docs.mjs', { cwd: repo() }).stdout, /No documentation format found/);
});

test('migrate-docs --plan writes only the mapping file', () => {
  const root = openspecProject();
  const before = fs.readdirSync(root).sort();
  const r = run('docs/migrate-docs.mjs', { args: ['--plan', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  const kinds = r.json.entries.map((e) => `${e.kind}:${e.source}`);
  assert.ok(kinds.includes('spec:openspec/specs/button/spec.md'));
  assert.ok(kinds.includes('plan:openspec/changes/select-search'));
  const hist = r.json.entries.find((e) => e.kind === 'history');
  assert.equal(hist.date, '2026-03-02'); assert.equal(hist.target, 'docs/specs/button/spec.md');
  assert.equal(hist.change, 'Ghost variant'); assert.equal(hist.reason, 'Marketing pages need a quiet button.');
  assert.deepEqual(fs.readdirSync(root).sort(), [...before, '.zero-friction'].sort());
  assert.deepEqual(fs.readdirSync(path.join(root, '.zero-friction')), ['migration.json']);
  assert.ok(fs.existsSync(path.join(root, 'openspec/specs/button/spec.md')));
});

test('migrate-docs --apply executes an edited mapping and removes the sources', () => {
  const root = openspecProject();
  run('docs/migrate-docs.mjs', { args: ['--plan'], cwd: root });
  const file = path.join(root, '.zero-friction/migration.json');
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const e of m.entries) if (e.target?.startsWith('docs/specs/')) e.target = e.target.replace('docs/specs/', 'docs/specs/components/');
  fs.writeFileSync(file, JSON.stringify(m));
  const r = run('docs/migrate-docs.mjs', { args: ['--apply', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  const button = fs.readFileSync(path.join(root, 'docs/specs/components/button/spec.md'), 'utf8');
  assert.match(button, /primary and ghost variants/);
  assert.match(button, /\| 2026-03-02 \| Ghost variant \| Marketing pages need a quiet button. \| - \|/);
  assert.match(button, /Imported from openspec\/specs\/button\/spec.md/);
  assert.match(fs.readFileSync(path.join(root, '.zero-friction/deliveries/select-search/plan.md'), 'utf8'), /Long lists are hard to scan[\s\S]*add input/);
  assert.ok(!fs.existsSync(path.join(root, 'openspec')));
  assert.ok(!fs.existsSync(file));
});

test('migrate-docs merges a second spec into an existing target and renumbers ADRs', () => {
  const root = repo();
  write(root, '.scratch/select/spec.md', '# Select\n\n- keyboard navigation\n');
  write(root, 'docs/specs/components/select/spec.md', '# Select\n\n- single selection\n\n## History\n\n| Date | Change | Reason | Issue |\n|---|---|---|---|\n');
  write(root, 'doc/adr/0001-oxlint.md', '# Oxlint\n');
  write(root, 'docs/adr/0001-tokens.md', '# Tokens\n');
  write(root, '.zero-friction/migration.json', JSON.stringify({ entries: [
    { kind: 'spec', source: '.scratch/select/spec.md', target: 'docs/specs/components/select/spec.md' },
    { kind: 'decision', source: 'doc/adr/0001-oxlint.md', target: 'docs/adr/0001-oxlint.md' },
  ] }));
  assert.equal(run('docs/migrate-docs.mjs', { args: ['--apply'], cwd: root }).code, 0);
  const s = fs.readFileSync(path.join(root, 'docs/specs/components/select/spec.md'), 'utf8');
  assert.ok(s.indexOf('keyboard navigation') < s.indexOf('## History'));
  assert.ok(fs.existsSync(path.join(root, 'docs/adr/0002-oxlint.md')));
  assert.ok(!fs.existsSync(path.join(root, '.scratch')));
});

test('the ADR folder of a set-up project (paths.decisions, default docs/adr) is not a format to migrate', () => {
  const root = repo({ version: 1 });
  write(root, 'docs/adr/0001-tokens.md', '# Tokens\n');
  let r = run('docs/detect-docs.mjs', { args: ['--json'], cwd: root });
  assert.deepEqual(r.json.formats.map((f) => f.format), ['zero-friction']);
  const legacy = repo({ version: 1, paths: { decisions: 'docs/decisions' } });
  write(legacy, 'docs/decisions/0001-tokens.md', '# Tokens\n');
  r = run('docs/detect-docs.mjs', { args: ['--json'], cwd: legacy });
  assert.deepEqual(r.json.formats.map((f) => f.format), ['zero-friction'], 'an older project keeps docs/decisions through the config');
});

test('migrate-docs keeps foreign ADRs already in docs/adr and moves others into paths.decisions', () => {
  const fresh = repo();
  write(fresh, 'docs/adr/0001-use-signals.md', '# Use signals\n');
  let r = run('docs/migrate-docs.mjs', { args: ['--plan', '--json'], cwd: fresh });
  assert.deepEqual(r.json.entries.map((e) => `${e.kind}:${e.source}`), ['keep:docs/adr/0001-use-signals.md']);
  const legacy = repo({ version: 1, paths: { decisions: 'docs/decisions' } });
  write(legacy, 'adr/0001-use-signals.md', '# Use signals\n');
  r = run('docs/migrate-docs.mjs', { args: ['--plan', '--json'], cwd: legacy });
  assert.equal(r.json.entries.find((e) => e.kind === 'decision').target, 'docs/decisions/0001-use-signals.md');
  const set = repo({ version: 1 });
  write(set, 'docs/adr/0001-tokens.md', '# Tokens\n');
  write(set, '.scratch/select/spec.md', '# Select\n');
  r = run('docs/migrate-docs.mjs', { args: ['--plan', '--json'], cwd: set });
  assert.ok(r.json.entries.some((e) => e.kind === 'keep' && e.source === 'docs/adr/0001-tokens.md'), 'own ADRs are listed for review during a migration');
  const quiet = repo({ version: 1 });
  write(quiet, 'docs/adr/0001-tokens.md', '# Tokens\n');
  assert.deepEqual(run('docs/migrate-docs.mjs', { args: ['--plan', '--json'], cwd: quiet }).json.entries, [], 'nothing to migrate, nothing listed');
});

test('the config template writes ADRs to docs/adr and leaves the languages to setup', () => {
  const t = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'scripts/config/templates/config.json'), 'utf8'));
  assert.equal(t.paths.decisions, 'docs/adr');
  assert.deepEqual(t.languages, { specs: '', release: '' });
});

test('migrate-docs --apply without a mapping refuses', () => {
  assert.equal(run('docs/migrate-docs.mjs', { args: ['--apply'], cwd: repo() }).code, 1);
});

test('spec-layout moves flat specs into folders, splits Terms into glossary.md, rewrites links and indexes the glossary', () => {
  const root = repo({ languages: { specs: 'en' } });
  write(root, 'docs/specs/components/select.md', '# Select\n\nPicks one.\n\n## Terms\n\n- trigger: the button that opens the list.\n\n## Related\n\n- components/field.md: same border\n- [field](field.md)\n\n## History\n\n| Date | Change | Reason | Issue |\n|---|---|---|---|\n');
  write(root, 'docs/specs/components/field.md', '# Field\n\n## Terms\n\n- {{term}}: {{meaning}}\n\n## History\n');
  write(root, 'docs/GLOSSARY.md', '# Glossary\n\n## Project-wide terms\n\n- token: a CSS variable\n\n## Index\n\n| Term | Specs |\n|---|---|\n| old | x |\n');
  write(root, 'AGENTS.md', 'See docs/specs/components/select.md.\n');
  const d = run('docs/detect-docs.mjs', { args: ['--json'], cwd: root });
  assert.equal(d.json.formats.find((f) => f.format === 'zero-friction').counts.flatSpecs, 2);
  const r = run('docs/spec-layout.mjs', { args: ['migrate', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  const spec = fs.readFileSync(path.join(root, 'docs/specs/components/select/spec.md'), 'utf8');
  assert.match(spec, /## Terms\n\n\[glossary\.md\]\(glossary\.md\)/);
  assert.match(spec, /- components\/field\/spec\.md: same border/);
  assert.match(spec, /\[field\]\(\.\.\/field\/spec\.md\)/);
  assert.match(fs.readFileSync(path.join(root, 'docs/specs/components/select/glossary.md'), 'utf8'), /^# Terms: Select\n\n- trigger: the button/);
  assert.ok(!fs.existsSync(path.join(root, 'docs/specs/components/field/glossary.md')), 'no glossary without real terms');
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'docs/specs/components/field/spec.md'), 'utf8'), /## Terms/);
  assert.match(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'), /docs\/specs\/components\/select\/spec\.md/);
  const g = fs.readFileSync(path.join(root, 'docs/GLOSSARY.md'), 'utf8');
  assert.match(g, /- token: a CSS variable/);
  assert.match(g, /\| trigger \| \[components\/select\]\(specs\/components\/select\/glossary\.md\) \|/);
  assert.doesNotMatch(g, /\| old \|/);
  assert.match(run('docs/spec-layout.mjs', { args: ['plan'], cwd: root }).stdout, /already uses the folder layout/);
});

test('spec-layout index lists words that several subjects define differently, and skips retired subjects', () => {
  const root = repo({ languages: { specs: 'en' } });
  write(root, 'docs/specs/components/button/spec.md', '# Button\n');
  write(root, 'docs/specs/components/button/glossary.md', '# Terms: Button\n\n- variant: filled, outline or text.\n- ripple: the press effect.\n');
  write(root, 'docs/specs/foundations/theme/spec.md', '# Theme\n');
  write(root, 'docs/specs/foundations/theme/glossary.md', '# Terms: Theme\n\n- variant: light or dark palette.\n');
  write(root, 'docs/specs/components/_retired/chip/glossary.md', '# Terms: Chip\n\n- variant: old chip styles.\n');
  write(root, 'docs/GLOSSARY.md', '# Glossary\n\n## Project-wide terms\n\n- token: a CSS variable\n');
  const r = run('docs/spec-layout.mjs', { args: ['index', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.sameWord, ['variant']);
  const g = fs.readFileSync(path.join(root, 'docs/GLOSSARY.md'), 'utf8');
  assert.match(g, /## Same word, different meaning\n\n\| Term \| Subject \| Meaning \|/);
  assert.match(g, /\| variant \| \[components\/button\]\(specs\/components\/button\/glossary\.md\) \| filled, outline or text\. \|/);
  assert.match(g, /\| variant \| \[foundations\/theme\]\(specs\/foundations\/theme\/glossary\.md\) \| light or dark palette\. \|/);
  assert.doesNotMatch(g, /chip/);
  assert.doesNotMatch(g, /\| ripple \| .*\| .* \| .* \|/, 'a word one subject defines stays out of the same-word table');
  // Once only one subject defines the word, the section goes away.
  fs.rmSync(path.join(root, 'docs/specs/foundations/theme/glossary.md'));
  assert.equal(run('docs/spec-layout.mjs', { args: ['index'], cwd: root }).code, 0);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'docs/GLOSSARY.md'), 'utf8'), /Same word/);
});

test('spec-layout retire moves a subject to _retired with a History row and names who still links it', () => {
  const root = repo({ languages: { specs: 'pt-BR' } });
  write(root, 'docs/specs/components/chip/spec.md', '# Chip\n\n## Histórico\n\n| Data | Mudança | Motivo | Issue |\n|---|---|---|---|\n');
  write(root, 'docs/specs/components/tag/spec.md', '# Tag\n\n## Related\n\n- components/chip/spec.md: replaces it\n');
  write(root, 'docs/GLOSSARY.md', '# Glossário\n');
  assert.equal(run('docs/spec-layout.mjs', { args: ['retire', 'components/chip'], cwd: root }).code, 1, 'reason is required');
  const r = run('docs/spec-layout.mjs', { args: ['retire', 'components/chip', '--reason', 'tag cobre os dois usos', '--replaced-by', 'components/tag', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.to, 'docs/specs/components/_retired/chip');
  assert.deepEqual(r.json.stillLinkedFrom, ['docs/specs/components/tag/spec.md']);
  const spec = fs.readFileSync(path.join(root, 'docs/specs/components/_retired/chip/spec.md'), 'utf8');
  assert.match(spec, /\| aposentado, substituído por components\/tag \| tag cobre os dois usos \| - \|/);
  assert.ok(!fs.existsSync(path.join(root, 'docs/specs/components/chip')));
  assert.equal(run('docs/spec-layout.mjs', { args: ['retire', 'components/_retired/chip', '--reason', 'x'], cwd: root }).code, 1);
});

test('spec-layout leaves extra files beside a subject spec alone', () => {
  const root = repo({ languages: { specs: 'en' } });
  write(root, 'docs/specs/components/button/spec.md', '# Button\n\n## History\n');
  write(root, 'docs/specs/components/button/examples.md', '# Examples\n');
  write(root, 'docs/specs/components/select.md', '# Select\n');
  const r = run('docs/spec-layout.mjs', { args: ['plan', '--json'], cwd: root });
  assert.deepEqual(r.json.moves.map((m) => m.from), ['docs/specs/components/select.md'], r.stderr);
});

test('migrate-docs carries the questions old docs leave open into the spec or plan', () => {
  const root = openspecProject();
  write(root, 'openspec/specs/select/spec.md', '# Select\n\n- single selection\n- the list closes on blur (TBD: also on Escape?)\n');
  write(root, 'openspec/changes/select-search/design.md', '# Design\n\n## Decisions\n- filter on the client\n\n## Open Questions\n- Match accents (São = Sao)?\n- Minimum characters before filtering?\n\n## Risks\n- long lists\n');
  write(root, '.specify/memory/constitution.md', '# Constitution\n');
  write(root, 'specs/002-login/spec.md', '# Login\n\n- Lock the account after [NEEDS CLARIFICATION: how many failed attempts?]\n');
  run('docs/migrate-docs.mjs', { args: ['--plan'], cwd: root });
  const file = path.join(root, '.zero-friction/migration.json');
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  const qs = m.entries.filter((e) => e.kind === 'question');
  assert.deepEqual(qs.map((q) => q.text).sort(), ['Match accents (São = Sao)?', 'Minimum characters before filtering?', 'how many failed attempts?', 'the list closes on blur (TBD: also on Escape?)'].sort());
  assert.ok(!qs.some((q) => /long lists|filter on the client/.test(q.text)));
  // The person moves the select spec into components/: its questions follow.
  for (const e of m.entries) if (e.kind === 'spec' && e.source.includes('select')) e.target = 'docs/specs/components/select/spec.md';
  fs.writeFileSync(file, JSON.stringify(m));
  assert.equal(run('docs/migrate-docs.mjs', { args: ['--apply'], cwd: root }).code, 0);
  const select = fs.readFileSync(path.join(root, 'docs/specs/components/select/spec.md'), 'utf8');
  assert.match(select, /## Open questions\n\n- the list closes on blur \(TBD: also on Escape\?\)\n[\s\S]*## History/);
  const plan = fs.readFileSync(path.join(root, '.zero-friction/deliveries/select-search/plan.md'), 'utf8');
  assert.equal((plan.match(/Match accents/g) || []).length, 1);
  assert.match(fs.readFileSync(path.join(root, 'docs/specs/login/spec.md'), 'utf8'), /## Open questions\n\n- how many failed attempts\?/);
});
