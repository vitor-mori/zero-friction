import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmp, write, run, PLUGIN } from './helpers.mjs';

const skills = (r) => r.json.stacks.filter((s) => s.kind === 'stack').map((s) => s.skill);

test('every stack pack has a valid stack.json, a SKILL.md with the same name and default globs', () => {
  const dir = path.join(PLUGIN, 'stacks');
  const packs = fs.readdirSync(dir).filter((d) => fs.statSync(path.join(dir, d)).isDirectory());
  assert.ok(packs.length >= 6);
  for (const p of packs) {
    const s = JSON.parse(fs.readFileSync(path.join(dir, p, 'stack.json'), 'utf8'));
    assert.equal(s.skill, p);
    assert.ok(s.label && Array.isArray(s.globs) && s.globs.length, `${p} globs`);
    assert.ok((s.detect.files || []).length + (s.detect.packageDeps || []).length + (s.detect.contains || []).length > 0, `${p} detect`);
    for (const c of s.detect.contains || []) new RegExp(c.pattern, 'm');
    const md = fs.readFileSync(path.join(dir, p, 'SKILL.md'), 'utf8');
    assert.match(md, new RegExp(`^---\\nname: ${p}\\n`));
    assert.match(md, /<!-- setup:/, `${p} has "This project" placeholders`);
  }
});

test('detect-stacks finds Nx, Angular, lint and Storybook in an Nx + Angular monorepo', () => {
  const root = tmp();
  write(root, 'nx.json', '{}');
  write(root, 'package.json', JSON.stringify({ devDependencies: { nx: '24.1.0', '@angular/core': '22.3.0', eslint: '10.0.0', prettier: '3.10.0', '@storybook/angular': '10.1.0' } }));
  write(root, 'libs/ui/project.json', '{}');
  write(root, 'node_modules/flutter-thing/pubspec.yaml', 'dependencies:\n  flutter:\n    sdk: flutter\n');
  const r = run('setup/detect-stacks.mjs', { args: ['--json', '--root', root] });
  assert.deepEqual(skills(r), ['linting-and-formatting', 'using-component-workshops', 'working-in-angular', 'working-in-nx']);
});

test('detect-stacks finds Spring Boot in Gradle and Maven builds', () => {
  const g = tmp();
  write(g, 'settings.gradle.kts', 'rootProject.name = "api"\n');
  write(g, 'app/build.gradle.kts', 'plugins {\n  id("org.springframework.boot") version "4.2.0"\n}\n');
  assert.deepEqual(skills(run('setup/detect-stacks.mjs', { args: ['--json', '--root', g] })), ['working-in-spring-boot']);
  const m = tmp();
  write(m, 'pom.xml', '<project><parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId></parent></project>');
  assert.deepEqual(skills(run('setup/detect-stacks.mjs', { args: ['--json', '--root', m] })), ['working-in-spring-boot']);
});

test('detect-stacks finds Flutter and Widgetbook but not a Dart-only package', () => {
  const f = tmp();
  write(f, 'pubspec.yaml', 'name: app\nenvironment:\n  sdk: ^3.14.0\ndependencies:\n  flutter:\n    sdk: flutter\n');
  write(f, 'widgetbook/pubspec.yaml', 'name: wb\ndependencies:\n  widgetbook: ^3.25.0\n  flutter:\n    sdk: flutter\n');
  assert.deepEqual(skills(run('setup/detect-stacks.mjs', { args: ['--json', '--root', f] })), ['using-component-workshops', 'working-in-flutter']);
  const d = tmp();
  write(d, 'pubspec.yaml', 'name: cli\nenvironment:\n  sdk: ^3.14.0\n');
  assert.match(run('setup/detect-stacks.mjs', { args: ['--root', d] }).stdout, /No stack pack matches/);
});

test('install-stack-skills copies the chosen packs without stack.json and suggests stackSkills', () => {
  const root = tmp();
  const r = run('setup/install-stack-skills.mjs', { args: ['--json', '--root', root, '--skills', 'working-in-nx,working-in-angular'] });
  assert.equal(r.code, 3, 'exits 3 while "This project" placeholders are unfilled');
  assert.deepEqual(r.json.unfilled, ['working-in-nx', 'working-in-angular']);
  assert.deepEqual(r.json.installed.map((i) => i.skill), ['working-in-nx', 'working-in-angular']);
  assert.ok(fs.existsSync(path.join(root, '.claude/skills/working-in-nx/SKILL.md')));
  assert.ok(fs.existsSync(path.join(root, '.claude/skills/working-in-nx/references')));
  assert.ok(!fs.existsSync(path.join(root, '.claude/skills/working-in-nx/stack.json')));
  assert.deepEqual(r.json.stackSkills['nx.json'], ['working-in-nx']);
  assert.deepEqual(r.json.stackSkills['**/*.ts'], ['working-in-angular']);
});

test('install-stack-skills keeps an edited pack unless --force, and rejects unknown packs', () => {
  const root = tmp();
  write(root, '.claude/skills/working-in-flutter/SKILL.md', 'edited by the project');
  const r = run('setup/install-stack-skills.mjs', { args: ['--json', '--root', root, '--skills', 'working-in-flutter,working-in-cobol'] });
  assert.equal(r.code, 1);
  assert.equal(r.json.skipped[0].skill, 'working-in-flutter');
  assert.deepEqual(r.json.unknown, ['working-in-cobol']);
  assert.equal(fs.readFileSync(path.join(root, '.claude/skills/working-in-flutter/SKILL.md'), 'utf8'), 'edited by the project');
  run('setup/install-stack-skills.mjs', { args: ['--root', root, '--skills', 'working-in-flutter', '--force'] });
  assert.match(fs.readFileSync(path.join(root, '.claude/skills/working-in-flutter/SKILL.md'), 'utf8'), /^---\nname: working-in-flutter/);
});

test('install-stack-skills --dry-run writes nothing and needs --skills', () => {
  const root = tmp();
  const r = run('setup/install-stack-skills.mjs', { args: ['--root', root, '--skills', 'working-in-nx', '--dry-run'] });
  assert.match(r.stdout, /would install working-in-nx/);
  assert.ok(!fs.existsSync(path.join(root, '.claude')));
  assert.equal(run('setup/install-stack-skills.mjs', { args: ['--root', root] }).code, 2);
});

test('install-stack-skills --fill writes "This project", --drafts installs from-scratch skills and removes the drafts', () => {
  const root = tmp();
  write(root, '.claude/skills/working-in-spring-boot/.keep', '');
  fs.rmSync(path.join(root, '.claude/skills/working-in-spring-boot/.keep'));
  write(root, '.zero-friction/stack-skills/fill.json', JSON.stringify({ 'working-in-spring-boot': '- Pattern files: `src/main/java/App.java`\n- Commands: `./gradlew test`\n- Declined: Spotless' }));
  write(root, '.zero-friction/stack-skills/writing-sql/SKILL.md', '---\nname: writing-sql\ndescription: x\n---\n# SQL\n');
  const r = run('setup/install-stack-skills.mjs', { args: ['--json', '--root', root, '--skills', 'working-in-spring-boot', '--fill', '.zero-friction/stack-skills/fill.json', '--drafts', '.zero-friction/stack-skills'] });
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.installed.map((i) => i.skill), ['working-in-spring-boot', 'writing-sql'], 'an empty folder counts as not installed');
  const md = fs.readFileSync(path.join(root, '.claude/skills/working-in-spring-boot/SKILL.md'), 'utf8');
  assert.match(md, /## This project\n\n- Pattern files: `src\/main\/java\/App.java`\n- Commands: `.\/gradlew test`\n- Declined: Spotless\n\n## /, 'the fill replaces the section up to the next heading');
  assert.doesNotMatch(md, /<!-- setup:/);
  assert.ok(fs.existsSync(path.join(root, '.claude/skills/writing-sql/SKILL.md')));
  assert.ok(!fs.existsSync(path.join(root, '.zero-friction/stack-skills')), 'drafts removed');
  assert.ok(!fs.readdirSync(path.join(root, '.claude/skills')).some((d) => d.endsWith('.zf-tmp')));
});

test('placeDir copies into the target when the rename fails with EPERM (Windows, folder held open)', async () => {
  const { placeDir } = await import('../../scripts/setup/install-stack-skills.mjs');
  const root = tmp();
  const target = path.join(root, '.claude/skills/working-in-nx');
  fs.mkdirSync(target, { recursive: true });
  write(root, '.claude/skills/working-in-nx/stale.md', 'old');
  const eperm = () => { const e = new Error('EPERM: operation not permitted, rename'); e.code = 'EPERM'; throw e; };
  placeDir((d) => { write(d, 'SKILL.md', '---\nname: working-in-nx\n---\n'); write(d, 'references/a.md', 'a'); }, target, { rename: eperm });
  assert.ok(fs.existsSync(path.join(target, 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(target, 'references/a.md')));
  assert.ok(!fs.existsSync(path.join(target, 'stale.md')), 'old content replaced');
  assert.ok(!fs.existsSync(`${target}.zf-tmp`), 'staging removed');
  assert.throws(() => placeDir(() => {}, path.join(root, '.claude/skills/x'), { rename: eperm }), /no SKILL.md/);
  assert.ok(!fs.existsSync(path.join(root, '.claude/skills/x')), 'no empty folder on failure');
});

test('install-stack-skills --fill on a skill that is not installed is an error', () => {
  const root = tmp();
  write(root, 'fill.json', JSON.stringify({ 'working-in-nx': 'x' }));
  const r = run('setup/install-stack-skills.mjs', { args: ['--json', '--root', root, '--fill', 'fill.json'] });
  assert.equal(r.code, 1);
  assert.match(r.json.errors[0], /working-in-nx, which is not installed/);
});

test('check-stack-skills reports missing, empty, unfilled and stray folders with the exact fix, and passes when all are in', () => {
  const root = tmp();
  write(root, '.zero-friction/config.json', JSON.stringify({ stackSkills: { 'src/**/*.java': ['working-in-spring-boot', 'writing-sql'], '**/*.dart': ['working-in-flutter'] } }));
  fs.mkdirSync(path.join(root, '.claude/skills/working-in-spring-boot'), { recursive: true });
  fs.mkdirSync(path.join(root, '.claude/skills/stray'), { recursive: true });
  run('setup/install-stack-skills.mjs', { args: ['--root', root, '--skills', 'working-in-flutter'] });
  let r = run('setup/check-stack-skills.mjs', { args: ['--json', '--root', root] });
  assert.equal(r.code, 1);
  const byName = Object.fromEntries(r.json.pending.map((p) => [p.skill, p]));
  assert.equal(byName['working-in-spring-boot'].problem, 'folder without SKILL.md');
  assert.match(byName['working-in-spring-boot'].fix, /install-stack-skills\.mjs" --skills working-in-spring-boot$/);
  assert.equal(byName['writing-sql'].problem, 'missing');
  assert.match(byName['writing-sql'].fix, /^write \.zero-friction\/stack-skills\/writing-sql\/SKILL\.md, then node ".*" --drafts/);
  assert.match(byName['working-in-flutter'].problem, /placeholders/);
  assert.deepEqual(r.json.empty, ['.claude/skills/stray']);

  write(root, '.zero-friction/stack-skills/fill.json', JSON.stringify({ 'working-in-spring-boot': '- Commands: `mvn test`', 'working-in-flutter': '- Commands: `flutter test`' }));
  write(root, '.zero-friction/stack-skills/writing-sql/SKILL.md', '---\nname: writing-sql\ndescription: x\n---\n# SQL\n');
  fs.rmSync(path.join(root, '.claude/skills/stray'), { recursive: true });
  assert.equal(run('setup/install-stack-skills.mjs', { args: ['--root', root, '--skills', 'working-in-spring-boot', '--fill', '.zero-friction/stack-skills/fill.json', '--drafts', '.zero-friction/stack-skills'] }).code, 0);
  r = run('setup/check-stack-skills.mjs', { args: ['--root', root] });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /All stack skills in stackSkills are installed/);
  assert.equal(run('setup/check-stack-skills.mjs', { args: ['--root', tmp()] }).code, 2);
});

test('install-stack-skills points copied packs at the committed shim instead of ${CLAUDE_PLUGIN_ROOT}, and writes the shim', () => {
  const root = tmp();
  write(root, 'package.json', '{}');
  const r = run('setup/install-stack-skills.mjs', { args: ['--json', '--root', root, '--skills', 'making-uis-accessible,using-component-workshops,working-in-nx'] });
  assert.equal(r.code, 3, r.stderr);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const texts = walk(path.join(root, '.claude/skills')).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(f, 'utf8'));
  assert.ok(texts.every((t) => !t.includes('${CLAUDE_PLUGIN_ROOT}')), 'no plugin variable left in a project skill');
  assert.ok(texts.some((t) => /node \.zero-friction\/bin\/zf\.mjs [\w-]+\/[\w-]+\.mjs/.test(t)), 'a plugin command rewritten to the shim');
  assert.ok(fs.existsSync(path.join(root, '.zero-friction/bin/zf.mjs')), 'the shim the rewritten commands call');
  const shim = fs.readFileSync(path.join(root, '.zero-friction/bin/zf.mjs'), 'utf8');
  assert.match(shim, /folder>\/<script>\.mjs/, 'the shim takes <folder>/<script>.mjs');
});

test('install-stack-skills --repath holds a pack\'s paths to the folders stackSkills maps it to', async () => {
  const { skillFolders, packPaths } = await import('../../scripts/setup/install-stack-skills.mjs');
  assert.deepEqual(skillFolders({ stackSkills: { 'apps/mobile/**/*.dart': ['working-in-flutter'] }, projects: [{ path: 'libs/ui', stackSkills: ['working-in-flutter'] }] }, 'working-in-flutter'), ['apps/mobile', 'libs/ui']);
  assert.deepEqual(skillFolders({ stackSkills: { '**/*.dart': ['working-in-flutter'] } }, 'working-in-flutter'), [], 'mapped everywhere: no narrowing');
  assert.deepEqual(packPaths({ globs: ['**/*.dart'], detect: { files: ['pubspec.yaml'] } }, ['apps/mobile']), ['apps/mobile/**/*.dart', 'pubspec.yaml']);
  const root = tmp();
  run('setup/install-stack-skills.mjs', { args: ['--root', root, '--skills', 'working-in-flutter'] });
  write(root, '.zero-friction/config.json', JSON.stringify({ stackSkills: { 'apps/mobile/**/*.dart': ['working-in-flutter'] } }));
  const r = run('setup/install-stack-skills.mjs', { args: ['--root', root, '--repath', '--json'] });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.repathed[0].skill, 'working-in-flutter');
  const md = fs.readFileSync(path.join(root, '.claude/skills/working-in-flutter/SKILL.md'), 'utf8');
  assert.match(md, /paths:\n(\s+- .*\n)*\s+- "apps\/mobile\/\*\*\/\*\.dart"/);
  assert.doesNotMatch(md, /- "\*\*\/\*\.dart"/);
  assert.deepEqual(run('setup/install-stack-skills.mjs', { args: ['--root', root, '--repath', '--json'] }).json.repathed, [], 'a second run changes nothing');
});
