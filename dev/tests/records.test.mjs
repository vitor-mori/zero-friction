import test from 'node:test';
import { createRequire } from 'node:module';
const require_ = createRequire(import.meta.url);
import assert from 'node:assert/strict';
import { repo, write, run, git, tmp } from './helpers.mjs';

const CFG = {
  gitHost: { baseBranch: 'main', kind: 'none', mode: 'branch-only' },
  paths: { specs: 'docs/specs', decisions: 'docs/adr' },
  commands: { affectedChecks: [], formatFile: {}, lintFile: {} },
  projects: [{ name: 'hadrons', path: 'libs/hadrons', type: 'library', tags: ['npm:public'] }, { name: 'shell', path: 'apps/shell', type: 'app' }],
};

// A library workspace like the one the builder migration ran in: a spec per subject, an OpenSpec folder kept beside
// it, a CHANGES.md buffer, a usage skill, a stack skill that names the library's project.json, and an unrelated ADR.
function workspace() {
  const root = repo(CFG);
  write(root, 'nx.json', '{ "targetDefaults": {} }\n');
  write(root, 'libs/hadrons/project.json', '{\n  "targets": {\n    "build": {\n      "executor": "@nx/angular:package"\n    }\n  }\n}\n');
  write(root, 'libs/hadrons/package.json', '{ "name": "@p/hadrons", "dependencies": { "tslib": "^2.8.0" } }\n');
  write(root, 'libs/hadrons/index.ts', 'export const a = 1;\n');
  write(root, 'libs/hadrons/skills/using-hadrons/SKILL.md', '---\nname: using-hadrons\ndescription: Uses hadrons. Not for others.\n---\n');
  write(root, 'docs/specs/packages/hadrons/spec.md', '# hadrons\n\n## History\n\n| Data | Mudança | Motivo | Issue |\n|---|---|---|---|\n');
  write(root, 'openspec/specs/hadrons/spec.md', '# hadrons\n');
  write(root, 'CHANGES.md', '# Unreleased\n');
  write(root, 'docs/adr/0001-tokens.md', '# Tokens\n');
  write(root, '.claude/skills/working-in-nx/SKILL.md', 'Pattern files: `libs/hadrons/project.json` (ng-packagr lib).\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'workspace');
  git(root, 'checkout', '-q', '-b', 'DEV-1-hadrons');
  return root;
}

const byKind = (r) => Object.fromEntries(r.items.map((i) => [`${i.kind}|${i.file}`, i.status]));

test('records: a builder swap in a published library owes spec, migration buffer and decision record, and points at the rest', () => {
  const root = workspace();
  write(root, 'libs/hadrons/project.json', '{\n  "targets": {\n    "build": {\n      "executor": "@nx/angular:library"\n    }\n  }\n}\n');
  write(root, 'nx.json', '{ "targetDefaults": { "@nx/angular:library": { "cache": true } } }\n');
  write(root, 'libs/hadrons/package.json', '{ "name": "@p/hadrons", "exports": { ".": "./index.ts" } }\n');
  const r = JSON.parse(run('delivery/records.mjs', { cwd: root, args: ['--json'] }).stdout);
  const k = byKind(r);
  assert.equal(k['spec|docs/specs/packages/hadrons/spec.md'], 'missing');
  assert.equal(k['spec (openspec)|openspec/specs/hadrons/spec.md'], 'check', 'the format the project already keeps is checked too');
  assert.equal(k['migration buffer|CHANGES.md'], 'missing');
  assert.equal(k['usage skill|libs/hadrons/skills/using-hadrons/SKILL.md'], 'check');
  assert.equal(k['decision record|docs/adr/NNNN-<title>.md'], 'missing');
  assert.equal(k['skill|.claude/skills/working-in-nx/SKILL.md'], 'check');
  const text = run('delivery/records.mjs', { cwd: root }).stdout;
  assert.match(text, /missing decision record[^\n]*@nx\/angular:library/);
  assert.match(text, /^missing/m);
});

test('records: the same change with its records in place shows them present', () => {
  const root = workspace();
  write(root, 'libs/hadrons/project.json', '{\n  "targets": {\n    "build": {\n      "executor": "@nx/angular:library"\n    }\n  }\n}\n');
  write(root, 'docs/specs/packages/hadrons/spec.md', '# hadrons\n\n## History\n\n| Data | Mudança | Motivo | Issue |\n|---|---|---|---|\n| 2026-12-24 | build pelo @nx/angular:library | ng-packagr descontinuado | DEV-1 |\n');
  write(root, 'CHANGES.md', '# Unreleased\n\n- [improve] hadrons: build pelo @nx/angular:library\n');
  write(root, 'docs/adr/0002-libs-com-nx-angular-library.md', '# Libs com `@nx/angular:library`\n');
  write(root, '.claude/skills/working-in-nx/SKILL.md', 'Pattern files: `libs/hadrons/project.json` (`@nx/angular:library`).\n');
  const k = byKind(JSON.parse(run('delivery/records.mjs', { cwd: root, args: ['--json'] }).stdout));
  assert.equal(k['spec|docs/specs/packages/hadrons/spec.md'], 'present');
  assert.equal(k['migration buffer|CHANGES.md'], 'present');
  assert.equal(k['decision record|docs/adr/0002-libs-com-nx-angular-library.md'], 'present');
  assert.equal(k['skill|.claude/skills/working-in-nx/SKILL.md'], undefined, 'an updated skill is not listed');
});

test('records: an app change with no spec and no workspace file owes nothing', () => {
  const root = workspace();
  write(root, 'apps/shell/main.ts', 'console.log(1);\n');
  const r = JSON.parse(run('delivery/records.mjs', { cwd: root, args: ['--json'] }).stdout);
  assert.deepEqual(r.items, []);
  assert.match(run('delivery/records.mjs', { cwd: root }).stdout, /No records owed/);
});

test('records: a spec format kept as reference is named as such, not to be written', () => {
  const root = workspace();
  const cfg = JSON.parse(require_('fs').readFileSync(`${root}/.zero-friction/config.json`, 'utf8'));
  cfg.docsKeptAsReference = ['openspec'];
  write(root, '.zero-friction/config.json', JSON.stringify(cfg));
  git(root, 'commit', '-qam', 'reference');
  write(root, 'libs/hadrons/index.ts', 'export const a = 2;\n');
  const r = JSON.parse(run('delivery/records.mjs', { cwd: root, args: ['--json'] }).stdout);
  const item = r.items.find((i) => i.file === 'openspec/specs/hadrons/spec.md');
  assert.equal(item.kind, 'spec (openspec, reference)');
  assert.match(item.why, /kept as reference/);
});

test('records: the exit gate names the missing ones once, after the checks pass, and only for the session', () => {
  const root = workspace();
  write(root, 'libs/hadrons/index.ts', 'export const a = 2;\n');
  const input = { cwd: root, session_id: `rec-${Date.now()}`, hook_event_name: 'Stop' };
  const first = run('hooks/exit-gate.mjs', { input });
  assert.equal(first.json?.decision, 'block', first.stdout + first.stderr);
  assert.match(first.json.reason, /owes records[\s\S]*spec: docs\/specs\/packages\/hadrons\/spec\.md/);
  assert.equal(run('hooks/exit-gate.mjs', { input }).stdout, '', 'shown once');
  assert.equal(run('hooks/exit-gate.mjs', { input: { ...input, session_id: `rec-a-${Date.now()}`, agent_id: 'a1', hook_event_name: 'SubagentStop' } }).stdout, '', 'an implementer reports; the session writes the records');
});

test('records: a Java package split that makes package-private types public in a published library is a visibility question', () => {
  const root = repo({ ...CFG, projects: [{ name: 'gravitons', path: 'libs/gravitons', type: 'library', tags: ['npm:public'] }] });
  write(root, 'libs/gravitons/src/ai/AiRelay.java', 'package ai;\n\nclass AiRelay {\n  String findKey() { return ""; }\n}\n');
  write(root, 'libs/gravitons/src/ai/AiApi.java', 'package ai;\n\npublic class AiApi {}\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'ai');
  git(root, 'checkout', '-q', '-b', 'DEV-5');
  git(root, 'rm', '-q', 'libs/gravitons/src/ai/AiRelay.java');
  write(root, 'libs/gravitons/src/ai/relay/AiRelay.java', 'package ai.relay;\n\npublic class AiRelay {\n  public String findKey() { return ""; }\n}\n');
  git(root, 'mv', 'libs/gravitons/src/ai/AiApi.java', 'libs/gravitons/src/ai/api.java');
  const r = JSON.parse(run('delivery/records.mjs', { cwd: root, args: ['--json'] }).stdout);
  const v = r.items.find((i) => i.kind === 'visibility');
  assert.ok(v, JSON.stringify(r.items));
  assert.equal(v.status, 'missing');
  assert.match(v.file, /AiRelay/); assert.match(v.file, /findKey/);
  assert.doesNotMatch(v.file, /AiApi/, 'a type that was already public is not new');
});

test('records: each new consumer-facing CHANGES entry needs its line in the release summary, unless marked internal; push.mjs holds it', () => {
  const root = workspace();
  write(root, 'RELEASE-SUMMARY.md', '# Próxima versão\n\nO select ganhou busca.\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'summary');
  write(root, 'CHANGES.md', '# Unreleased\n\n- Breaking: `NavService.go` now returns a promise\n- `time-picker` shows AM/PM in 12-hour locales\n- Faster internal build <!-- internal -->\n');
  let r = JSON.parse(run('delivery/records.mjs', { cwd: root, args: ['--json'] }).stdout);
  let s = r.items.find((i) => i.kind === 'release summary');
  assert.equal(s.status, 'missing', JSON.stringify(r.items));
  assert.match(s.why, /2 of the 2 new CHANGES\.md entries/);
  const bare = tmp('zf-origin-'); git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'entries');
  const push = run('delivery/push.mjs', { cwd: root, args: ['--json', '--dry-run'] });
  assert.equal(push.code, 1); assert.match(push.json.problems.join(' '), /RELEASE-SUMMARY\.md: 2 of the 2/);
  write(root, 'RELEASE-SUMMARY.md', '# Próxima versão\n\nO select ganhou busca. O `NavService` agora devolve uma promessa (quebra). O time-picker mostra AM/PM.\n');
  r = JSON.parse(run('delivery/records.mjs', { cwd: root, args: ['--json'] }).stdout);
  s = r.items.find((i) => i.kind === 'release summary');
  assert.equal(s.status, 'present', s.why);
});
