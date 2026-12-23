#!/usr/bin/env node
// Sets a project up for Codex and Gemini CLI next to Claude Code, so the three read the same instructions, skills
// and hooks. Claude Code needs nothing here: it has the plugin and .claude/skills.
//   AGENTS.md         read by Codex as it is; Gemini CLI reads it once .gemini/settings.json lists it in
//                     context.fileName (written here, next to GEMINI.md, which keeps working)
//   .agents/skills    read by Codex and Gemini CLI; kept as a copy of .claude/skills through `mirror`
//                     (mirror.mjs sync, refreshed by install-stack-skills), unless the project already writes its
//                     skills in .agents/skills (then that folder is the source and nothing is changed)
//   plugin            Codex installs the plugin from the same marketplace; Gemini CLI gets the extension that
//                     gemini-extension.mjs builds
//
// Usage: other-agents.mjs check [--json]
//        other-agents.mjs setup --agents codex,gemini [--link] [--dry-run] [--json]
//          --link  also build and link the Gemini CLI extension on this machine (gemini-extension.mjs build --link)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { mirrors, syncMirror } from '../lib/gates.mjs';
import { buildExtension, linkExtension, DEFAULT_DIR } from './gemini-extension.mjs';

export const AGENTS = ['codex', 'gemini'];
const SKILLS_FROM = '.claude/skills';
const SKILLS_TO = '.agents/skills';
const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '');

const onPath = (cmd) => spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' }).status === 0;
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const skillDirs = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'SKILL.md'))).map((e) => e.name); } catch { return []; } };

// Whether Gemini CLI reads AGENTS.md in this project (context.fileName in .gemini/settings.json).
export function geminiReadsAgents(root) {
  const names = readJson(path.join(root, '.gemini', 'settings.json'))?.context?.fileName;
  return [].concat(names || []).includes('AGENTS.md');
}

// Adds AGENTS.md to context.fileName in .gemini/settings.json, keeping the rest of the file and GEMINI.md.
export function writeGeminiSettings(root, { dryRun = false } = {}) {
  const file = path.join(root, '.gemini', 'settings.json');
  const data = readJson(file) || {};
  const names = [].concat(data.context?.fileName || []);
  if (names.includes('AGENTS.md')) return false;
  data.context = { ...(data.context || {}), fileName: ['AGENTS.md', ...(names.length ? names : ['GEMINI.md'])] };
  if (!dryRun) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n'); }
  return true;
}

// How the project's skills reach .agents/skills: 'mirror' (a mirror already covers it), 'own' (the project writes
// its skills there, so it is the source), 'add' (a mirror from .claude/skills can be added) or 'none' (no skills).
export function skillsPlan(root, config) {
  const ms = mirrors(config).map((m) => ({ from: norm(m.from), to: norm(m.to) }));
  if (ms.some((m) => m.to === SKILLS_TO || m.from === SKILLS_TO)) return 'mirror';
  const own = skillDirs(path.join(root, SKILLS_TO)).filter((n) => !skillDirs(path.join(root, SKILLS_FROM)).includes(n));
  if (own.length) return 'own';
  return skillDirs(path.join(root, SKILLS_FROM)).length ? 'add' : 'none';
}

// Codex's install of the plugin on this machine: the version in its cache, or null.
export function codexPlugin(env = process.env) {
  const cache = path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'plugins', 'cache');
  try {
    for (const m of fs.readdirSync(cache)) {
      const dir = path.join(cache, m, 'zero-friction');
      if (fs.existsSync(dir)) return fs.readdirSync(dir).sort().pop() || null;
    }
  } catch {}
  return null;
}

export function check(root, config, env = process.env) {
  const ext = readJson(path.join(DEFAULT_DIR, 'gemini-extension.json'));
  return {
    codex: { cli: onPath('codex'), plugin: codexPlugin(env) },
    gemini: { cli: onPath('gemini'), extension: ext?.version || null, readsAgents: geminiReadsAgents(root) },
    skills: skillsPlan(root, config),
  };
}

export function setup(root, config, { agents = AGENTS, link = false, dryRun = false } = {}) {
  const done = [];
  const notes = [];
  const plan = skillsPlan(root, config);
  if (plan === 'add') {
    if (!dryRun) {
      const file = path.join(root, '.zero-friction', 'config.json');
      const data = readJson(file) || {};
      data.mirror = [...(Array.isArray(data.mirror) ? data.mirror : []), { from: SKILLS_FROM, to: SKILLS_TO }];
      fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
      syncMirror(root, { ...config, mirror: data.mirror });
    }
    done.push(`mirror ${SKILLS_FROM} -> ${SKILLS_TO}`);
  } else if (plan === 'own') notes.push(`${SKILLS_TO} already holds skills of its own: it stays the source; Codex and Gemini CLI read it as it is.`);
  if (agents.includes('gemini')) {
    if (writeGeminiSettings(root, { dryRun })) done.push('.gemini/settings.json: context.fileName lists AGENTS.md');
    if (link && !dryRun) {
      const b = buildExtension();
      const l = onPath('gemini') ? linkExtension(b.dir) : { ok: false, output: 'gemini is not on PATH' };
      done.push(`Gemini CLI extension ${b.version} built in ${b.dir}${l.ok ? ' and linked' : ''}`);
      if (!l.ok) notes.push(`Link the Gemini CLI extension: gemini extensions link "${b.dir}" (${l.output})`);
    } else notes.push('Each person who uses Gemini CLI runs once: node .zero-friction/bin/zf.mjs gemini build --link');
  }
  if (agents.includes('codex')) notes.push('Each person who uses Codex installs the plugin once: codex plugin marketplace add vitor-mori/zero-friction (or the folder of a clone), then codex plugin add zero-friction@zero-friction; Codex asks to trust its hooks once (/hooks).');
  return { done, notes, skills: plan };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'link', 'dry-run']);
  const { root, config } = loadConfig();
  const cmd = _[0] || 'check';
  if (cmd === 'check') {
    const r = check(root, config);
    console.log(flags.json ? JSON.stringify(r, null, 2) : [
      `Codex: ${r.codex.cli ? 'on PATH' : 'not on PATH'}; plugin ${r.codex.plugin ? r.codex.plugin : 'not installed'}`,
      `Gemini CLI: ${r.gemini.cli ? 'on PATH' : 'not on PATH'}; extension ${r.gemini.extension || 'not built'}; ${r.gemini.readsAgents ? 'reads' : 'does not read'} AGENTS.md`,
      `Skills for both: ${{ mirror: 'mirrored to .agents/skills', own: '.agents/skills is the project\'s own', add: 'not in .agents/skills yet (setup adds the mirror)', none: 'the project has none' }[r.skills]}`,
    ].join('\n'));
  } else if (cmd === 'setup') {
    const agents = list(flags.agents).filter((a) => AGENTS.includes(a));
    if (!agents.length) { console.error(`--agents takes ${AGENTS.join(', ')}`); process.exit(2); }
    const r = setup(root, config, { agents, link: !!flags.link, dryRun: !!flags['dry-run'] });
    console.log(flags.json ? JSON.stringify(r, null, 2) : [...r.done.map((d) => `Done: ${d}`), ...r.notes].join('\n') || 'Nothing to do.');
  } else { console.error('Usage: other-agents.mjs check [--json] | setup --agents codex,gemini [--link] [--dry-run] [--json]'); process.exit(2); }
}
