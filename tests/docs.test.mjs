import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run } from './helpers.mjs';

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
  assert.equal(hist.date, '2026-03-02'); assert.equal(hist.target, 'docs/specs/button.md');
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
  const button = fs.readFileSync(path.join(root, 'docs/specs/components/button.md'), 'utf8');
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
  write(root, 'docs/specs/components/select.md', '# Select\n\n- single selection\n\n## History\n\n| Date | Change | Reason | Issue |\n|---|---|---|---|\n');
  write(root, 'docs/adr/0001-oxlint.md', '# Oxlint\n');
  write(root, 'docs/decisions/0001-tokens.md', '# Tokens\n');
  write(root, '.zero-friction/migration.json', JSON.stringify({ entries: [
    { kind: 'spec', source: '.scratch/select/spec.md', target: 'docs/specs/components/select.md' },
    { kind: 'decision', source: 'docs/adr/0001-oxlint.md', target: 'docs/decisions/0001-oxlint.md' },
  ] }));
  assert.equal(run('docs/migrate-docs.mjs', { args: ['--apply'], cwd: root }).code, 0);
  const s = fs.readFileSync(path.join(root, 'docs/specs/components/select.md'), 'utf8');
  assert.ok(s.indexOf('keyboard navigation') < s.indexOf('## History'));
  assert.ok(fs.existsSync(path.join(root, 'docs/decisions/0002-oxlint.md')));
  assert.ok(!fs.existsSync(path.join(root, '.scratch')));
});

test('migrate-docs --apply without a mapping refuses', () => {
  assert.equal(run('docs/migrate-docs.mjs', { args: ['--apply'], cwd: repo() }).code, 1);
});
