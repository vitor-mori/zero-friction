import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmp, write, run, PLUGIN } from './helpers.mjs';
import { withPaths, packPaths } from '../../scripts/setup/install-stack-skills.mjs';

const ctx = (root) => run('setup/detect-context.mjs', { args: ['--json', '--root', root] }).json;
const ids = (list) => list.map((e) => e.id).sort();

test('every signal entry names an area, a kind and at least one signal, and every pack it names exists', () => {
  const { entries } = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'scripts/setup/detect-context/signals.json'), 'utf8'));
  const packs = new Set(fs.readdirSync(path.join(PLUGIN, 'stacks')));
  const seen = new Set();
  for (const e of entries) {
    assert.ok(!seen.has(e.id), `${e.id} once`); seen.add(e.id);
    assert.ok(['stack', 'protocol', 'database', 'ai', 'connection'].includes(e.area), `${e.id} area`);
    assert.ok(e.kind && e.label, `${e.id} kind and label`);
    assert.ok(['npm', 'py', 'go', 'cargo', 'gem', 'composer', 'nuget', 'pub', 'mix', 'jvm', 'files', 'compose', 'text'].some((k) => (e[k] || []).length), `${e.id} has a signal`);
    if (e.pack) assert.ok(packs.has(e.pack), `${e.id} names pack ${e.pack}`);
    for (const t of e.text || []) new RegExp(t.pattern, 'm');
  }
});

test('a Lit app with a WebSocket feed and a Figma link: Lit is unlisted with its caveats, the protocol and the design link are found', () => {
  const root = tmp();
  write(root, 'package.json', JSON.stringify({ dependencies: { lit: '3.3.3', ws: '8.18.0' }, devDependencies: { vite: '7.0.0' } }));
  write(root, 'src/feed-list.ts', "import { LitElement, html } from 'lit';\n");
  write(root, 'README.md', 'Design: https://www.figma.com/design/abc123/Feed\n');
  const r = ctx(root);
  const lit = r.stackParts.find((p) => p.id === 'lit');
  assert.ok(lit && lit.pack === null, 'Lit has no pack');
  assert.ok(lit.seeds.some((s) => /thousands of components/.test(s)), 'the mass-rendering caveat is a seed');
  assert.ok(lit.dimensions.includes('accessibility') && lit.dimensions.includes('performance'));
  assert.deepEqual(r.withoutSkill, ['lit']);
  assert.deepEqual(ids(r.protocols), ['websocket']);
  assert.ok(r.connections.some((c) => c.id === 'figma'));
  assert.ok(!r.missing.some((m) => m.id === 'design-system'), 'a design link is not asked again');
  assert.ok(r.missing.some((m) => m.id === 'ci'));
});

test('a Go gRPC service on Postgres: Go unlisted, gRPC and Postgres found, contract not asked, observability and hosting asked', () => {
  const root = tmp();
  write(root, 'go.mod', 'module example.com/orders\n\ngo 1.26\n\nrequire (\n\tgoogle.golang.org/grpc v1.78.0\n\tgithub.com/jackc/pgx/v5 v5.8.0\n)\n');
  write(root, 'cmd/server/main.go', 'package main\n');
  write(root, 'proto/orders/v1/orders.proto', 'syntax = "proto3";\n');
  write(root, 'docker-compose.yml', 'services:\n  db:\n    image: postgres:19\n');
  const r = ctx(root);
  assert.deepEqual(r.unlisted, ['go']);
  assert.deepEqual(ids(r.protocols), ['grpc']);
  assert.ok(r.databases.some((d) => d.id === 'postgres'));
  const missing = r.missing.map((m) => m.id);
  assert.ok(!missing.includes('api-contract'), 'the .proto is the contract');
  assert.ok(missing.includes('observability') && missing.includes('hosting') && missing.includes('migrations'));
  assert.ok(r.domainPacks.includes('designing-apis') && r.domainPacks.includes('working-with-databases'));
});

test('a FastAPI service calling Claude with pgvector: FastAPI unlisted, the AI API and the vector store found, evals asked', () => {
  const root = tmp();
  write(root, 'pyproject.toml', '[project]\nname = "helpdesk"\ndependencies = [\n  "fastapi>=0.130",\n  "anthropic>=0.80",\n  "psycopg[binary]>=3.3",\n  "pgvector>=0.4",\n]\n');
  write(root, 'app/main.py', 'from fastapi import FastAPI\n');
  const r = ctx(root);
  assert.ok(r.unlisted.includes('fastapi'));
  assert.ok(r.ai.some((a) => a.id === 'anthropic'));
  assert.ok(r.databases.some((d) => d.id === 'vector') && r.databases.some((d) => d.id === 'postgres'));
  assert.ok(r.missing.some((m) => m.id === 'ai-evals'));
  assert.ok(r.domainPacks.includes('building-ai-features'));
});

test('an empty folder asks for the goal and nothing else', () => {
  const root = tmp();
  write(root, 'README.md', '# clinic\n');
  const r = ctx(root);
  assert.equal(r.empty, true);
  assert.deepEqual(r.missing.map((m) => m.id), ['goal']);
});

test('an unlisted part counts as covered by a project skill that names it', () => {
  const root = tmp();
  write(root, 'package.json', JSON.stringify({ dependencies: { lit: '3.3.3' } }));
  write(root, 'src/a.ts', '');
  write(root, '.claude/skills/writing-lit-components/SKILL.md', '---\nname: writing-lit-components\ndescription: Guides Lit components.\n---\n');
  const r = ctx(root);
  assert.equal(r.stackParts.find((p) => p.id === 'lit').projectSkill, 'writing-lit-components');
  assert.deepEqual(r.withoutSkill, []);
});

test('stack packs get paths in the installed frontmatter; domain packs do not', () => {
  const md = '---\nname: working-in-go\ndescription: x\npaths:\n  - "old/**"\n---\n# body\n';
  const out = withPaths(md, ['**/*.go', 'go.mod']);
  assert.match(out, /^---\nname: working-in-go\ndescription: x\npaths:\n  - "\*\*\/\*\.go"\n  - "go\.mod"\n---\n# body\n$/);
  assert.deepEqual(packPaths({ kind: 'domain', globs: ['**/*.ts'] }), []);
  assert.deepEqual(packPaths({ globs: ['**/*.ts'], detect: { files: ['angular.json'] } }), ['**/*.ts', 'angular.json']);
  const root = tmp();
  write(root, 'angular.json', '{}');
  const r = run('setup/install-stack-skills.mjs', { args: ['--skills', 'working-in-angular,securing-services', '--root', root, '--json'] });
  assert.ok([0, 3].includes(r.code), r.stderr);
  assert.match(fs.readFileSync(path.join(root, '.claude/skills/working-in-angular/SKILL.md'), 'utf8'), /^---\n[\s\S]*\npaths:\n  - "\*\*\/\*\.ts"/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, '.claude/skills/securing-services/SKILL.md'), 'utf8'), /\npaths:/);
  const marker = JSON.parse(fs.readFileSync(path.join(root, '.claude/skills/working-in-angular/.zero-friction-pack.json'), 'utf8'));
  assert.equal(marker.format, 2);
});

test('a pack skill installed before paths existed counts as outdated and --update adds them, keeping This project', () => {
  const root = tmp();
  write(root, 'angular.json', '{}');
  run('setup/install-stack-skills.mjs', { args: ['--skills', 'working-in-angular', '--root', root] });
  const dir = path.join(root, '.claude/skills/working-in-angular');
  const md = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8').replace(/\npaths:\n(  - .*\n)+/, '\n').replace(/## This project\n[\s\S]*?\n## /, '## This project\n\nOur rule.\n\n## ');
  fs.writeFileSync(path.join(dir, 'SKILL.md'), md);
  const marker = JSON.parse(fs.readFileSync(path.join(dir, '.zero-friction-pack.json'), 'utf8'));
  delete marker.format;
  fs.writeFileSync(path.join(dir, '.zero-friction-pack.json'), JSON.stringify(marker));
  const r = run('setup/install-stack-skills.mjs', { args: ['--update', '--root', root, '--json'] });
  assert.equal(r.json.updated.length, 1);
  const after = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
  assert.match(after, /\npaths:\n/);
  assert.match(after, /Our rule\./);
});

test('lint-skill knows the frontmatter fields Claude Code reads and warns on effort or model in a skill Claude loads', async () => {
  const { frontmatterFields } = await import('../../scripts/friction/lint-skill.mjs');
  const msgs = (fm, kind) => frontmatterFields(fm, kind).map(([l, m]) => `${l}: ${m}`);
  assert.deepEqual(msgs({ name: 'x', description: 'd', paths: '', 'allowed-tools': '' }, 'skill'), []);
  assert.match(msgs({ name: 'x', allowed_tools: 'Read' }, 'skill')[0], /^warning: frontmatter key "allowed_tools"/);
  assert.match(msgs({ name: 'x', effort: 'high' }, 'skill')[0], /^warning: effort on a skill/);
  assert.deepEqual(msgs({ name: 'x', effort: 'high', context: 'fork' }, 'skill'), []);
  assert.match(msgs({ name: 'x', effort: 'huge' }, 'agent')[0], /^error: effort "huge"/);
  assert.deepEqual(msgs({ name: 'r', model: 'sonnet', effort: 'medium', maxTurns: '30', omitClaudeMd: 'true', color: 'cyan' }, 'agent'), []);
  assert.match(msgs({ name: 'r', model: 'gpt-5' }, 'agent')[0], /^error: model "gpt-5"/);
});

test('the plugin researcher runs on a smaller model with a turn cap; implementer and reviewer follow the session', async () => {
  const { frontmatter } = await import('../../scripts/friction/lint-skill.mjs');
  const fm = (n) => frontmatter(fs.readFileSync(path.join(PLUGIN, 'agents', `${n}.md`), 'utf8'));
  assert.equal(fm('researcher').model, 'sonnet');
  assert.ok(Number(fm('researcher').maxTurns) > 0);
  for (const n of ['implementer', 'reviewer']) { assert.equal(fm(n).model, undefined, `${n} model`); assert.equal(fm(n).effort, undefined, `${n} effort`); }
});

test('check-stack-skills holds a skill setup wrote to its shape: paths, caveats with checks, no effort or model', async () => {
  const { setupSkillShape } = await import('../../scripts/setup/check-stack-skills.mjs');
  const good = '---\nname: working-in-go\ndescription: x\npaths:\n  - "**/*.go"\nmetadata:\n  written-by: zero-friction setup\n---\n# Go\n\n## Caveats\n\n- **No deadline:** bites on slow calls. Check: a test with a cancelled context.\n\n## This project\n';
  assert.deepEqual(setupSkillShape(good), []);
  assert.deepEqual(setupSkillShape(good.replace('paths:\n  - "**/*.go"\n', 'effort: high\n')), ['no paths in the frontmatter', 'effort or model in the frontmatter']);
  assert.deepEqual(setupSkillShape(good.replace('Check: a test with a cancelled context.', 'Watch it.')), ['1 caveat(s) without "Check:"']);
  assert.deepEqual(setupSkillShape('---\nname: usage\ndescription: x\n---\n# no caveats, not written by setup\n'), []);
  const root = tmp();
  write(root, '.zero-friction/config.json', JSON.stringify({ stackSkills: { '**/*.go': ['working-in-go'] } }));
  write(root, '.claude/skills/working-in-go/SKILL.md', good.replace('Check: a test with a cancelled context.', 'Watch it.'));
  const r = run('setup/check-stack-skills.mjs', { args: ['--root', root, '--json'] });
  assert.equal(r.code, 1);
  assert.match(r.json.pending[0].problem, /without "Check:"/);
});

test('the git host comes from git itself: a remote not named origin, a worktree, and an unsupported host as a limitation', async () => {
  const { spawnSync } = await import('node:child_process');
  const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });
  const root = tmp();
  git(root, 'init', '-q', '-b', 'main');
  write(root, 'package.json', '{}');
  git(root, 'remote', 'add', 'upstream', 'https://user:secret@dev.azure.com/acme/shop/_git/shop');
  const r = ctx(root);
  assert.equal(r.gitHost.host, 'azure-devops');
  assert.equal(r.gitHost.supported, false);
  assert.doesNotMatch(r.gitHost.url, /secret/);
  assert.match(r.limitations[0], /azure-devops[\s\S]*no PR, pipeline or issue scripts/);
  git(root, 'remote', 'add', 'origin', 'git@github.com:acme/shop.git');
  git(root, '-c', 'user.email=t@e', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
  const wt = path.join(tmp(), 'wt');
  git(root, 'worktree', 'add', '-q', wt);
  const w = ctx(wt);
  assert.equal(w.gitHost.host, 'github', 'a worktree\'s .git is a file; origin wins over the first remote');
  assert.equal(w.limitations, undefined);
});

test('an installed pack never counts as covering an unlisted part, and a folder that may be home is not walked', () => {
  const root = tmp();
  write(root, 'package.json', JSON.stringify({ dependencies: { lit: '3.3.3' } }));
  write(root, '.claude/skills/composing-screens/SKILL.md', '---\nname: composing-screens\ndescription: Screens with Lit, React or Angular components.\n---\n');
  write(root, '.claude/skills/composing-screens/.zero-friction-pack.json', '{"pack":"composing-screens"}');
  assert.deepEqual(ctx(root).withoutSkill, ['lit']);
  const home = tmp();
  write(home, 'notes.txt', 'x');
  write(home, 'Downloads/app/package.json', JSON.stringify({ dependencies: { lit: '3.3.3' } }));
  const h = ctx(home);
  assert.equal(h.partial, true);
  assert.match(h.warning, /only the files at the top[\s\S]*--scan/);
  assert.equal(h.empty, false);
  assert.deepEqual(h.stackParts, []);
  const all = run('setup/detect-context.mjs', { args: ['--json', '--root', home, '--scan'] }).json;
  assert.ok(all.stackParts.some((p) => p.id === 'lit'));
  assert.equal(all.truncated, false);
});

test('detect-stacks lists git files only: ignored virtual environments and caches never count', async () => {
  const { listFiles } = await import('../../scripts/setup/detect-stacks.mjs');
  const { spawnSync } = await import('node:child_process');
  const root = tmp();
  spawnSync('git', ['init', '-q'], { cwd: root });
  write(root, '.gitignore', '.venv/\nnotes/\n');
  write(root, 'src/app.py', '');
  write(root, '.venv/lib/site.py', '');
  write(root, 'notes/a.md', '');
  write(root, '__pycache__/x.pyc', '');
  const files = listFiles(root);
  assert.equal(files[0], '.gitignore', 'root files first');
  assert.ok(files.includes('src/app.py'));
  assert.ok(!files.some((f) => f.startsWith('.venv/') || f.startsWith('notes/')));
  const walked = listFiles(root, { git: false });
  assert.ok(!walked.some((f) => f.startsWith('.venv/') || f.startsWith('__pycache__/')), 'the walk skips them by name');
});
