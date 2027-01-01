#!/usr/bin/env node
// Shell graders get this as $EDD_SKILL: checks a project skill that setup wrote for a stack with no pack.
//   $EDD_SKILL <name regex> [--paths] [--caveats <n>] [--checks] [--match <regex>] [--dated] [--cases] [--mapped]
// The skill is the one folder under .claude/skills (or .agents/skills) whose name matches. Exit 0 when every asked
// property holds, 1 with the reasons on stderr.
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(`--${f}`);
const opt = (f) => { const i = argv.indexOf(`--${f}`); return i >= 0 ? argv[i + 1] : undefined; };
const want = new RegExp(argv[0], 'i');
const homes = ['.claude/skills', '.agents/skills'].filter((d) => fs.existsSync(d));
const dirs = homes.flatMap((h) => fs.readdirSync(h).filter((n) => want.test(n) && fs.existsSync(path.join(h, n, 'SKILL.md'))).map((n) => path.join(h, n)));
const fail = (m) => { console.error(m); process.exit(1); };
if (!dirs.length) fail(`no skill folder matching /${argv[0]}/ in ${homes.join(', ') || '.claude/skills'}`);
const dir = dirs[0]; const name = path.basename(dir);
const md = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
const fm = (/^---\n([\s\S]*?)\n---/.exec(md) || [, ''])[1];
const section = (title) => { const m = new RegExp(`^## ${title}[^\\n]*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm').exec(md); return m ? m[1] : null; };
const problems = [];
if (has('paths') && !/^paths:/m.test(fm)) problems.push('no paths in the frontmatter');
const caveats = section('Caveats');
const bullets = caveats ? caveats.split('\n').filter((l) => /^\s*[-*] /.test(l)) : [];
if (opt('caveats') && bullets.length < Number(opt('caveats'))) problems.push(`Caveats has ${bullets.length} items, want ${opt('caveats')}`);
if (has('checks')) { const withCheck = bullets.filter((b) => /check|test|lint|measure|run |`[^`]+`/i.test(b)).length; if (!bullets.length || withCheck < Math.ceil(bullets.length * 0.6)) problems.push(`${withCheck} of ${bullets.length} caveats say how to check them`); }
if (opt('match') && !new RegExp(opt('match'), 'i').test(caveats || '')) problems.push(`Caveats does not mention /${opt('match')}/`);
if (has('dated') && !/20\d\d-\d\d(-\d\d)?/.test(section('Maintenance') || '')) problems.push('Maintenance has no dated source');
if (has('cases')) { const c = [`evals/skills/${name}/cases`, `.zero-friction/evals/skills/${name}/cases`].find((p) => fs.existsSync(p) && fs.readdirSync(p).length); if (!c) problems.push(`no eval cases for ${name}`); }
if (has('mapped')) { let cfg = {}; try { cfg = JSON.parse(fs.readFileSync('.zero-friction/config.json', 'utf8')); } catch { /* none */ } const all = [cfg.stackSkills, ...(cfg.projects || []).map((p) => p.stackSkills)].filter(Boolean).flatMap((m) => Object.values(m).flat()); if (!all.includes(name)) problems.push(`stackSkills does not map ${name}`); }
if (problems.length) fail(`${name}: ${problems.join('; ')}`);
console.log(`${name}: ok`);
