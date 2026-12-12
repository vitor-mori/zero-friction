import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmp, write, run, PLUGIN } from './helpers.mjs';

const skills = (r) => r.json.stacks.map((s) => s.skill);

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
  const r = run('stacks/detect-stacks.mjs', { args: ['--json', '--root', root] });
  assert.deepEqual(skills(r), ['linting-and-formatting', 'using-component-workshops', 'working-in-angular', 'working-in-nx']);
});

test('detect-stacks finds Spring Boot in Gradle and Maven builds', () => {
  const g = tmp();
  write(g, 'settings.gradle.kts', 'rootProject.name = "api"\n');
  write(g, 'app/build.gradle.kts', 'plugins {\n  id("org.springframework.boot") version "4.2.0"\n}\n');
  assert.deepEqual(skills(run('stacks/detect-stacks.mjs', { args: ['--json', '--root', g] })), ['working-in-spring-boot']);
  const m = tmp();
  write(m, 'pom.xml', '<project><parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId></parent></project>');
  assert.deepEqual(skills(run('stacks/detect-stacks.mjs', { args: ['--json', '--root', m] })), ['working-in-spring-boot']);
});

test('detect-stacks finds Flutter and Widgetbook but not a Dart-only package', () => {
  const f = tmp();
  write(f, 'pubspec.yaml', 'name: app\nenvironment:\n  sdk: ^3.14.0\ndependencies:\n  flutter:\n    sdk: flutter\n');
  write(f, 'widgetbook/pubspec.yaml', 'name: wb\ndependencies:\n  widgetbook: ^3.25.0\n  flutter:\n    sdk: flutter\n');
  assert.deepEqual(skills(run('stacks/detect-stacks.mjs', { args: ['--json', '--root', f] })), ['using-component-workshops', 'working-in-flutter']);
  const d = tmp();
  write(d, 'pubspec.yaml', 'name: cli\nenvironment:\n  sdk: ^3.14.0\n');
  assert.match(run('stacks/detect-stacks.mjs', { args: ['--root', d] }).stdout, /No stack pack matches/);
});

test('install-stack-skills copies the chosen packs without stack.json and suggests stackSkills', () => {
  const root = tmp();
  const r = run('stacks/install-stack-skills.mjs', { args: ['--json', '--root', root, '--skills', 'working-in-nx,working-in-angular'] });
  assert.equal(r.code, 0, r.stderr);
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
  const r = run('stacks/install-stack-skills.mjs', { args: ['--json', '--root', root, '--skills', 'working-in-flutter,working-in-cobol'] });
  assert.equal(r.code, 1);
  assert.equal(r.json.skipped[0].skill, 'working-in-flutter');
  assert.deepEqual(r.json.unknown, ['working-in-cobol']);
  assert.equal(fs.readFileSync(path.join(root, '.claude/skills/working-in-flutter/SKILL.md'), 'utf8'), 'edited by the project');
  run('stacks/install-stack-skills.mjs', { args: ['--root', root, '--skills', 'working-in-flutter', '--force'] });
  assert.match(fs.readFileSync(path.join(root, '.claude/skills/working-in-flutter/SKILL.md'), 'utf8'), /^---\nname: working-in-flutter/);
});

test('install-stack-skills --dry-run writes nothing and needs --skills', () => {
  const root = tmp();
  const r = run('stacks/install-stack-skills.mjs', { args: ['--root', root, '--skills', 'working-in-nx', '--dry-run'] });
  assert.match(r.stdout, /would install working-in-nx/);
  assert.ok(!fs.existsSync(path.join(root, '.claude')));
  assert.equal(run('stacks/install-stack-skills.mjs', { args: ['--root', root] }).code, 2);
});
