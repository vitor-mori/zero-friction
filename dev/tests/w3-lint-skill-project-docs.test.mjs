// lint-skill.mjs: a project's own skill under .claude/skills may link the project's decision records and specs
// (paths.decisions, paths.specs) without the "leaves the skill folder" warning; other links outside still warn.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmp, write } from './helpers.mjs';
import { lintFile, projectDocDirs } from '../../scripts/friction/lint-skill.mjs';

const SKILL = (links) => `---\nname: working-in-nx\ndescription: Works in the Nx workspace. Not for other tools.\n---\n\n# Nx\n\n## This project\n\n${links.map((l) => `- [${l}](${l})`).join('\n')}\n`;
const leaving = (file) => lintFile(file, 'skill').filter((i) => /leaves the skill folder/.test(i.msg)).map((i) => i.msg);

test('a project skill links docs/adr and docs/specs by default without the warning; other files outside still warn', () => {
  const root = tmp();
  write(root, 'docs/adr/0001-oxlint.md', '# oxlint\n');
  write(root, 'docs/specs/tooling/lint/spec.md', '# lint\n');
  write(root, 'docs/notes.md', '# notes\n');
  const file = write(root, '.claude/skills/working-in-nx/SKILL.md', SKILL(['../../../docs/adr/0001-oxlint.md', '../../../docs/specs/tooling/lint/spec.md', '../../../docs/notes.md']));
  assert.deepEqual(leaving(file), ['link ../../../docs/notes.md leaves the skill folder']);
  assert.deepEqual(projectDocDirs(file), [path.join(root, 'docs/adr'), path.join(root, 'docs/specs')]);
});

test('the configured paths.decisions and paths.specs are the folders; a plugin skill gets no exception', () => {
  const root = tmp();
  write(root, '.zero-friction/config.json', JSON.stringify({ paths: { decisions: 'decisions', specs: 'specs' } }));
  write(root, 'decisions/0001-x.md', '# x\n');
  write(root, 'docs/adr/0001-y.md', '# y\n');
  const file = write(root, '.claude/skills/working-in-nx/SKILL.md', SKILL(['../../../decisions/0001-x.md', '../../../docs/adr/0001-y.md']));
  assert.deepEqual(leaving(file), ['link ../../../docs/adr/0001-y.md leaves the skill folder']);
  const plugin = tmp();
  write(plugin, 'docs/adr/0001-z.md', '# z\n');
  const own = write(plugin, 'skills/working-in-nx/SKILL.md', SKILL(['../../docs/adr/0001-z.md']));
  assert.deepEqual(projectDocDirs(own), []);
  assert.deepEqual(leaving(own), ['link ../../docs/adr/0001-z.md leaves the skill folder']);
});
