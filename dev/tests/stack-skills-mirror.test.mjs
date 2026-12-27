import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, tmp } from './helpers.mjs';
import { installStackSkills, mirrorSkills, outdatedPacks, skillsHome } from '../../scripts/setup/install-stack-skills.mjs';
import { checkStackSkills } from '../../scripts/setup/check-stack-skills.mjs';
import { check } from '../../scripts/setup/addons.mjs';
import { allStackSkills, normalizeConfig } from '../../scripts/lib/config.mjs';
import { mirrorDiff, syncMirror } from '../../scripts/lib/gates.mjs';

const NODE_DIR = path.dirname(process.execPath);

function fakePack(name = 'working-in-a') {
  const stacks = tmp('zf-stacks-');
  write(stacks, `${name}/stack.json`, JSON.stringify({ skill: name, label: 'A', detect: { files: ['a.json'] }, globs: ['**/*.a'] }));
  write(stacks, `${name}/SKILL.md`, `---\nname: ${name}\ndescription: A. Not for B.\n---\n\nRule one.\n\n## This project\n\n<!-- setup: fill -->\n`);
  return stacks;
}

test('with mirror .agents/skills -> .claude/skills, packs go to the source and the copy is synced', () => {
  const stacks = fakePack();
  const config = { mirror: [{ from: '.agents/skills', to: '.claude/skills' }], stackSkills: { '**/*.a': ['working-in-a'] } };
  const root = repo(config);
  assert.equal(skillsHome(root), '.agents/skills');
  const r = installStackSkills(root, ['working-in-a'], { stacksDir: stacks, fill: { 'working-in-a': 'We use A.' } });
  assert.deepEqual(r.errors, []);
  assert.equal(r.installed[0].path.split(path.sep).join('/'), '.agents/skills/working-in-a');
  assert.ok(fs.existsSync(path.join(root, '.agents/skills/working-in-a/SKILL.md')));
  mirrorSkills(root);
  assert.ok(fs.existsSync(path.join(root, '.claude/skills/working-in-a/SKILL.md')), 'the copy has it');
  const loaded = normalizeConfig(config);
  assert.deepEqual(mirrorDiff(root, loaded), [], 'mirror check finds nothing extra');
  syncMirror(root, loaded);
  assert.ok(fs.existsSync(path.join(root, '.claude/skills/working-in-a/SKILL.md')), 'sync keeps it');
  const c = checkStackSkills(root, { stacksDir: stacks });
  assert.deepEqual(c.ok, ['working-in-a']);
  assert.deepEqual(c.pending, []);
  assert.deepEqual(outdatedPacks(root, { stacksDir: stacks }), []);
  write(stacks, 'working-in-a/SKILL.md', '---\nname: working-in-a\ndescription: A. Not for B.\n---\n\nRule two.\n\n## This project\n\n<!-- setup: fill -->\n');
  assert.deepEqual(outdatedPacks(root, { stacksDir: stacks }).map((o) => o.skill), ['working-in-a'], 'read in the source');
});

test('without such a mirror the packs stay in .claude/skills and a .claude -> .agents mirror is synced', () => {
  const stacks = fakePack();
  const root = repo({ mirror: [{ from: './.claude/skills/', to: '.agents/skills' }] });
  assert.equal(skillsHome(root), '.claude/skills');
  installStackSkills(root, ['working-in-a'], { stacksDir: stacks });
  mirrorSkills(root);
  assert.ok(fs.existsSync(path.join(root, '.agents/skills/working-in-a/SKILL.md')));
});

test('stack skills named by a project or a tag rule count, in the check and in the add-ons', () => {
  const config = normalizeConfig({
    stackSkills: { 'apps/**': ['top-skill'] },
    projects: [{ name: 'ui', path: 'libs/ui', tags: ['type:ui'], stackSkills: ['own-skill'] }, { name: 'web', path: 'apps/web', stackSkills: { '**/*.ts': 'mapped-skill' } }],
    tagRules: { 'type:ui': { stackSkills: ['using-component-workshops'] }, 'type:none': { stackSkills: ['nobody'] } },
  });
  assert.deepEqual(allStackSkills(config), ['mapped-skill', 'own-skill', 'top-skill', 'using-component-workshops']);
  const root = repo({ projects: [{ name: 'ui', path: 'libs/ui', tags: ['type:ui'], stackSkills: ['own-skill'] }], tagRules: { 'type:ui': { stackSkills: ['tag-skill'] } } });
  write(root, '.claude/skills/own-skill/SKILL.md', '---\nname: own-skill\n---\n');
  const c = checkStackSkills(root, { stacksDir: tmp('zf-nostacks-') });
  assert.deepEqual(c.ok, ['own-skill']);
  assert.deepEqual(c.pending.map((p) => p.skill), ['tag-skill']);
  const home = tmp('zf-home-');
  const state = check(root, config, { PATH: NODE_DIR, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude') }, home);
  assert.ok(state.mcp.some((m) => m.pack === 'using-component-workshops'), 'a pack named only by a tag rule gets its MCP server');
});

test('add-ons see a package installed in a workspace package, not only the root package.json', () => {
  const root = repo({});
  write(root, 'package.json', JSON.stringify({ name: 'root', workspaces: ['libs/*'] }));
  write(root, 'libs/ui/package.json', JSON.stringify({ name: 'ui', devDependencies: { '@storybook/addon-mcp': '1.0.0' } }));
  const config = normalizeConfig({ stackSkills: { '**': ['using-component-workshops'] } });
  const home = tmp('zf-home-');
  const state = check(root, config, { PATH: NODE_DIR, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude') }, home);
  const sb = state.mcp.find((m) => m.pack === 'using-component-workshops');
  assert.ok(sb);
  assert.equal(sb.present, true);
});
