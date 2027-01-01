#!/usr/bin/env node
// Checks that every stack skill the config names (top-level stackSkills, each project's and its tag rules') is really
// installed: <skills folder>/<name>/SKILL.md exists and has no "This project" placeholder left. The skills folder is
// .claude/skills, or the mirror source it copies (.agents/skills). Also reports empty skill folders (left by a write
// that was blocked). Prints, for each gap, the exact command that fixes it.
// Usage: check-stack-skills.mjs [--root <dir>] [--json]
// Exit codes: 0 all installed, 1 at least one pending, 2 no config.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot, loadConfig, allStackSkills } from '../lib/config.mjs';
import { loadPacks, STACKS_DIR } from './detect-stacks.mjs';
import { hasSkill, PLACEHOLDER, outdatedPacks, skillsHome } from './install-stack-skills.mjs';

const INSTALL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'install-stack-skills.mjs');
export const DRAFTS = '.zero-friction/stack-skills';

// A skill setup wrote for a stack with no pack (templates/stack-skill.md, marked `written-by: zero-friction setup`)
// has to carry what makes it worth loading: paths, and caveats that each say how to check them; and no effort or
// model, which would override the person's own level. Returns the problems, empty when the shape holds.
export function setupSkillShape(md) {
  const text = String(md).replace(/\r\n/g, '\n');
  const fm = (/^---\n([\s\S]*?)\n---/.exec(text) || [, ''])[1];
  if (!/written-by:\s*zero-friction setup/.test(fm)) return [];
  const out = [];
  if (!/^paths:/m.test(fm)) out.push('no paths in the frontmatter');
  if (/^(effort|model):/m.test(fm)) out.push('effort or model in the frontmatter');
  const m = /^## Caveats[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text);
  const bullets = m ? m[1].split('\n').filter((l) => /^\s*[-*] /.test(l)) : [];
  if (!bullets.length) out.push('no caveats under "## Caveats"');
  const unchecked = bullets.filter((b) => !/\bcheck\b/i.test(b)).length;
  if (unchecked) out.push(`${unchecked} caveat(s) without "Check:"`);
  return out;
}

export function checkStackSkills(root, { stacksDir = STACKS_DIR } = {}) {
  const file = path.join(root, '.zero-friction', 'config.json');
  if (!fs.existsSync(file)) return { root, error: 'no .zero-friction/config.json' };
  const { config } = loadConfig(root);
  const names = allStackSkills(config);
  const packs = new Set(loadPacks(stacksDir).map((p) => p.skill));
  const home = skillsHome(root, config);
  const skillsDir = path.join(root, home);
  const draftsDir = path.join(root, DRAFTS);
  const fillFile = path.join(draftsDir, 'fill.json');
  const node = (args) => `node "${INSTALL}" ${args}`;
  const ok = []; const pending = [];
  for (const name of names) {
    const dir = path.join(skillsDir, name);
    const fillArg = fs.existsSync(fillFile) ? ` --fill ${DRAFTS}/fill.json` : '';
    if (!hasSkill(dir)) {
      const problem = fs.existsSync(dir) ? 'folder without SKILL.md' : 'missing';
      let fix;
      if (fs.existsSync(path.join(draftsDir, name, 'SKILL.md'))) fix = node(`--drafts ${DRAFTS}`);
      else if (packs.has(name)) fix = node(`--skills ${name}${fillArg}`);
      else fix = `write ${DRAFTS}/${name}/SKILL.md, then ${node(`--drafts ${DRAFTS}`)}`;
      pending.push({ skill: name, problem, fix });
      continue;
    }
    if (PLACEHOLDER.test(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'))) {
      pending.push({ skill: name, problem: '"This project" still has setup placeholders', fix: fillArg ? node(fillArg.trim()) : `write ${DRAFTS}/fill.json with {"${name}": "<This project text>"}, then ${node(`--fill ${DRAFTS}/fill.json`)}` });
      continue;
    }
    const shape = setupSkillShape(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'));
    if (shape.length) { pending.push({ skill: name, problem: shape.join('; '), fix: `copy ${home}/${name} to ${DRAFTS}/${name}, fix it there, then ${node(`--drafts ${DRAFTS} --force`)}` }); continue; }
    ok.push(name);
  }
  const empty = fs.existsSync(skillsDir)
    ? fs.readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory() && !names.includes(e.name) && fs.readdirSync(path.join(skillsDir, e.name)).length === 0).map((e) => `${home}/${e.name}`)
    : [];
  // Pack skills older than the plugin's pack: not a failure, the skill still works; --update refreshes the generic part.
  const outdated = outdatedPacks(root, { stacksDir, config }).map((o) => ({ ...o, fix: node(`--update --skills ${o.skill}`) }));
  return { root, ok, pending, empty, outdated };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const r = checkStackSkills(path.resolve(flags.root || findProjectRoot()), { stacksDir: flags.stacks || STACKS_DIR });
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else if (r.error) console.log(r.error);
  else {
    for (const n of r.ok) console.log(`ok ${n}`);
    for (const p of r.pending) console.log(`PENDING ${p.skill}: ${p.problem}\n  fix: ${p.fix}`);
    for (const e of r.empty) console.log(`empty folder not in stackSkills: ${e} (remove it)`);
    for (const o of r.outdated) console.log(`older than the plugin's pack: ${o.skill} (${o.pack})\n  update: ${o.fix}`);
    if (!r.pending.length && !r.empty.length) console.log('All stack skills in stackSkills are installed.');
  }
  process.exit(r.error ? 2 : r.pending.length || r.empty.length ? 1 : 0);
}
