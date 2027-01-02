#!/usr/bin/env node
// Writes the project's stack skills into .claude/skills/ (or into the mirror source that .claude/skills copies, such
// as .agents/skills, and then syncs the copy) and prints the suggested stackSkills map.
// Setup runs this through Bash because Claude Code asks for approval before its own Write and Edit
// tools change files under .claude/, and with nobody there to approve (claude -p) those writes fail.
//
// Usage: install-stack-skills.mjs [--skills <packs>] [--fill <file.json>] [--drafts <dir>] [--root <dir>] [--force] [--dry-run] [--json]
//        install-stack-skills.mjs --update [--skills <packs>] [--dry-run] [--json]
//        install-stack-skills.mjs --repath [--json]
//   --repath  narrows the `paths` of every installed pack skill to the folders stackSkills maps it to (run once the
//             config's stackSkills is written), so in a mixed monorepo a pack loads only where its stack lives
//   --update  brings installed pack skills up to the plugin's current pack: every file from the pack is replaced and
//             the project's own "## This project" section, and any file the project added, are kept
//   --skills  packs the person accepted, copied from the plugin's stacks/ folder
//   --fill    JSON { "<skill>": "<markdown>" }: the body of each skill's "## This project" section
//   --drafts  folder with one subfolder per skill written from scratch (each with a SKILL.md); it is removed once all are installed
// Exit codes: 0 done, 1 unknown pack or bad input, 3 installed but a "This project" placeholder is still unfilled.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { findProjectRoot, loadConfig } from '../lib/config.mjs';
import { loadPacks, STACKS_DIR } from './detect-stacks.mjs';
import { mirrors, syncMirror } from '../lib/gates.mjs';
import { writeShim } from './agents-block.mjs';

const SKIP_FILES = new Set(['stack.json']);
export const PLACEHOLDER = /<!--\s*setup:/;
// Written next to an installed pack skill: which pack it came from and the hash of the pack's own text, so a later
// plugin version can tell the skill is out of date and refresh it without touching the project's section.
export const MARKER = '.zero-friction-pack.json';

function packFiles(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_FILES.has(e.name) || e.name === MARKER) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...packFiles(p, base)); else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out.sort();
}

// The "## This project" section's body, or null when the skill has none.
export function thisProject(md) {
  const lines = String(md).replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => /^## This project\s*$/.test(l));
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end).join('\n').trim();
}

// Hash of a pack's generic text: every file, with SKILL.md's "This project" section left out.
export function packHash(dir) {
  const h = crypto.createHash('sha1');
  for (const rel of packFiles(dir)) {
    let text = fs.readFileSync(path.join(dir, rel), 'utf8').replace(/\r\n/g, '\n');
    if (rel === 'SKILL.md') text = fillThisProject(text, '') ?? text;
    h.update(`${rel}\n${text}\n`);
  }
  return h.digest('hex').slice(0, 16);
}
// format 2: stack packs carry `paths` in their frontmatter; an older copy counts as outdated so --update adds it.
export const MARKER_FORMAT = 2;
// `written`: the files the plugin wrote into the installed skill (not the project's own, kept by an update) and the
// hash of their text as written, SKILL.md's "This project" body left out, so a later session can tell whether the
// project changed the generic part since (asWritten) before it updates the skill without asking.
export function writtenHash(dir, files) {
  const h = crypto.createHash('sha1');
  for (const rel of files) {
    let text = fs.readFileSync(path.join(dir, rel), 'utf8').replace(/\r\n/g, '\n');
    if (rel === 'SKILL.md') text = fillThisProject(text, '') ?? text;
    h.update(`${rel}\n${text}\n`);
  }
  return h.digest('hex').slice(0, 16);
}
const writeMarker = (dir, pack, extra = []) => {
  const files = packFiles(dir).filter((rel) => !extra.includes(rel));
  fs.writeFileSync(path.join(dir, MARKER), JSON.stringify({ pack: pack.skill, hash: packHash(pack.dir), format: MARKER_FORMAT, written: { hash: writtenHash(dir, files), files } }, null, 2) + '\n');
};
export function readMarker(dir) { try { return JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8')); } catch { return null; } }
// Whether the plugin's part of an installed skill is still as the plugin wrote it: true or false, null when its
// marker does not record it (written by an older plugin). A file of it missing counts as changed.
export function asWritten(dir) {
  const w = readMarker(dir)?.written;
  if (!w || typeof w.hash !== 'string' || !Array.isArray(w.files)) return null;
  try { return writtenHash(dir, w.files) === w.hash; } catch { return false; }
}

const normDir = (p) => String(p).replace(/\\/g, '/').replace(/^\.\/+|\/+$/g, '');
const CLAUDE_SKILLS = '.claude/skills';
const configOf = (root) => { try { return loadConfig(root).config; } catch { return {}; } };

// The folder stack skills are written to, relative to the root: .claude/skills, or, when .claude/skills is itself a
// mirror's copy (mirror { from: ".agents/skills", to: ".claude/skills" }), that mirror's source; a skill written
// straight into the copy would be an extra there, which push.mjs refuses and mirror.mjs sync deletes.
export function skillsHome(root, config = configOf(root)) {
  const m = mirrors(config).find((x) => normDir(x.to) === CLAUDE_SKILLS);
  return m ? normDir(m.from) : CLAUDE_SKILLS;
}

// Installed skills that came from a pack (marker, or a folder named like a pack with a "This project" section) and
// whose generic text differs from the pack now: [{ skill, pack }]. Read in skillsHome.
export function outdatedPacks(root, { stacksDir = STACKS_DIR, config } = {}) {
  const skillsDir = path.join(root, skillsHome(root, config || configOf(root)));
  if (!fs.existsSync(skillsDir)) return [];
  const packs = loadPacks(stacksDir);
  const out = [];
  for (const pack of packs) {
    for (const e of fs.readdirSync(skillsDir, { withFileTypes: true }).filter((x) => x.isDirectory())) {
      const dir = path.join(skillsDir, e.name);
      const marker = readMarker(dir);
      const fromPack = marker ? marker.pack === pack.skill : e.name === pack.skill && hasSkill(dir) && thisProject(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8')) !== null;
      if (!fromPack) continue;
      if (!marker || marker.hash !== packHash(pack.dir) || (marker.format || 1) < MARKER_FORMAT) out.push({ skill: e.name, pack: pack.skill });
    }
  }
  return out;
}

// Refreshes installed pack skills: the pack's files replace the generic ones; the project's "This project" body
// and the files the project added stay. Returns [{ skill, pack, changed }].
export function updateStackSkills(root, { skills = [], dryRun = false, stacksDir = STACKS_DIR, config = configOf(root) } = {}) {
  const packs = new Map(loadPacks(stacksDir).map((p) => [p.skill, p]));
  const targets = outdatedPacks(root, { stacksDir, config }).filter((o) => !skills.length || skills.includes(o.skill) || skills.includes(o.pack));
  const home = skillsHome(root, config);
  const done = [];
  for (const { skill, pack: packName } of targets) {
    const pack = packs.get(packName);
    const dir = path.join(root, home, skill);
    const own = thisProject(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8')) || '';
    const extra = packFiles(dir).filter((rel) => !packFiles(pack.dir).includes(rel));
    if (!dryRun) placeDir((d) => {
      copyDir(pack.dir, d);
      for (const rel of extra) { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.copyFileSync(path.join(dir, rel), path.join(d, rel)); }
      const md = fs.readFileSync(path.join(d, 'SKILL.md'), 'utf8');
      // A skill folder named apart from its pack keeps its own name in the frontmatter.
      const named = skill === packName ? md : md.replace(/^name:\s*.*$/m, `name: ${skill}`);
      fs.writeFileSync(path.join(d, 'SKILL.md'), fillThisProject(named, own) ?? named);
      if (localizeDir(d)) writeShim(root);
      addPaths(d, pack, skillFolders(config, skill));
      writeMarker(d, pack, extra);
    }, dir);
    done.push({ skill, pack: packName, kept: extra });
  }
  return done;
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (SKIP_FILES.has(e.name)) continue;
    const a = path.join(from, e.name); const b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
  }
}

// A skill folder counts as installed only when it holds a SKILL.md; an empty folder left by a blocked write does not.
export const hasSkill = (dir) => fs.existsSync(path.join(dir, 'SKILL.md'));

// Replaces the body of "## This project" (up to the next "## " heading) with the given markdown.
export function fillThisProject(md, body) {
  const lines = md.split('\n');
  const start = lines.findIndex((l) => /^## This project\s*$/.test(l));
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end < 0) end = lines.length;
  const text = String(body).trim();
  return [...lines.slice(0, start + 1), '', ...(text ? text.split('\n') : []), '', ...lines.slice(end)].join('\n');
}

// A stack pack (not a domain pack) gets `paths` in its frontmatter: Claude Code then lists the skill only once a file
// of that stack is read or edited, so a monorepo's other stacks stay out of the skill listing. Domain packs are
// concerns (security, cost) a request names before any file is open, so they stay listed.
export function packPaths(pack, folders = []) {
  if ((pack.kind || 'stack') === 'domain') return [];
  const globs = [...new Set([...(pack.globs || []), ...((pack.detect || {}).files || [])])];
  if (!folders.length) return globs;
  // A glob for files anywhere (**/...) is held to the folders that use the stack; a root file (nx.json) stays.
  return [...new Set(globs.flatMap((g) => (g.startsWith('**/') ? folders.map((f) => `${f}/${g}`) : [g])))];
}

const GLOB_CHARS = /[*?[\]{}!]/;
// The folders the config maps a skill to: the literal start of each stackSkills glob that names it, and the path of
// each project whose own stackSkills name it. Empty when any mapping reaches the whole repository (a glob that starts
// with a wildcard, a project at "."), because then the pack may load anywhere.
export function skillFolders(config, skill) {
  const names = (v) => [].concat(v || []);
  const out = new Set();
  let anywhere = false;
  const fromGlob = (g, base = '') => {
    const lead = [];
    for (const seg of String(g).split('/')) { if (GLOB_CHARS.test(seg)) break; lead.push(seg); }
    // A glob with no wildcard names a file or a folder: its folder is the start.
    const literal = !GLOB_CHARS.test(String(g));
    const dir = [normDir(base), ...(literal ? lead.slice(0, -1) : lead)].filter(Boolean).join('/');
    if (dir) out.add(dir); else anywhere = true;
  };
  const top = config?.stackSkills;
  if (Array.isArray(top)) { if (top.includes(skill)) anywhere = true; }
  else for (const [g, v] of Object.entries(top || {})) if (names(v).includes(skill)) fromGlob(g);
  for (const p of config?.projects || []) {
    const own = p.stackSkills;
    const base = normDir(p.path || '.');
    if (Array.isArray(own)) { if (own.includes(skill)) { if (base && base !== '.') out.add(base); else anywhere = true; } }
    else for (const [g, v] of Object.entries(own || {})) if (names(v).includes(skill)) fromGlob(g, base === '.' ? '' : base);
  }
  return anywhere ? [] : [...out].sort();
}

// Project skills copied from a pack name the plugin's scripts as `node "${CLAUDE_PLUGIN_ROOT}/scripts/<x>.mjs"`, a
// variable Claude Code fills only inside the plugin's own skills. In the project copy they become the committed shim
// (`node .zero-friction/bin/zf.mjs <x>.mjs`, which finds the installed plugin). Returns how many were rewritten.
export const SHIM_CMD = 'node .zero-friction/bin/zf.mjs';
export function localizeText(text) {
  let n = 0;
  const out = String(text).replace(/node\s+"?\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/([^"\s`)]+)"?/g, (_, rel) => { n++; return `${SHIM_CMD} ${rel}`; });
  return { text: out, count: n };
}
export function localizeDir(dir) {
  let count = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.md$/i.test(e.name)) { const r = localizeText(fs.readFileSync(p, 'utf8')); if (r.count) { fs.writeFileSync(p, r.text); count += r.count; } }
    }
  };
  walk(dir);
  return count;
}

export function withPaths(md, globs) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(md);
  if (!m || !globs.length) return md;
  const kept = [];
  const lines = m[1].split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (/^paths:/.test(lines[i])) { while (i + 1 < lines.length && /^\s+-\s/.test(lines[i + 1])) i++; continue; }
    kept.push(lines[i]);
  }
  const block = ['paths:', ...globs.map((g) => `  - ${JSON.stringify(g)}`)];
  return `---\n${[...kept, ...block].join('\n')}\n---\n${md.slice(m[0].length)}`;
}
const addPaths = (dir, pack, folders = []) => { const f = path.join(dir, 'SKILL.md'); const g = packPaths(pack, folders); if (g.length) fs.writeFileSync(f, withPaths(fs.readFileSync(f, 'utf8'), g)); };

// Narrows the paths of the installed pack skills to the folders stackSkills maps each to. Returns [{ skill, paths }]
// for the skills whose paths changed.
export function repathStackSkills(root, { stacksDir = STACKS_DIR, config = configOf(root), dryRun = false } = {}) {
  const packs = new Map(loadPacks(stacksDir).map((p) => [p.skill, p]));
  const skillsDir = path.join(root, skillsHome(root, config));
  if (!fs.existsSync(skillsDir)) return [];
  const done = [];
  for (const e of fs.readdirSync(skillsDir, { withFileTypes: true }).filter((x) => x.isDirectory())) {
    const dir = path.join(skillsDir, e.name);
    const pack = packs.get(readMarker(dir)?.pack);
    if (!pack || !hasSkill(dir)) continue;
    const globs = packPaths(pack, skillFolders(config, e.name));
    const file = path.join(dir, 'SKILL.md');
    const md = fs.readFileSync(file, 'utf8');
    const next = globs.length ? withPaths(md, globs) : md;
    if (next === md) continue;
    if (!dryRun) fs.writeFileSync(file, next);
    done.push({ skill: e.name, paths: globs });
  }
  return done;
}

const emptyDir = (dir) => { for (const e of fs.readdirSync(dir)) fs.rmSync(path.join(dir, e), { recursive: true, force: true }); };

// Writes a folder next to the target first and swaps it in, so a failure never leaves an empty or half-written skill.
// On Windows the rename can fail with EPERM when something holds the target folder open (an editor, a file watcher,
// the Nx daemon); then the target is emptied in place and the staged files are copied into it.
export function placeDir(fill, target, { rename = fs.renameSync } = {}) {
  const staging = `${target}.zf-tmp`;
  fs.rmSync(staging, { recursive: true, force: true });
  try {
    fill(staging);
    if (!hasSkill(staging)) throw new Error(`no SKILL.md in ${staging}`);
    try {
      fs.rmSync(target, { recursive: true, force: true });
      rename(staging, target);
    } catch (e) {
      if (!['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY', 'EEXIST', 'EXDEV'].includes(e.code)) throw e;
      try {
        if (fs.existsSync(target)) emptyDir(target);
        copyDir(staging, target);
        if (!hasSkill(target)) throw new Error(`copy into ${target} left no SKILL.md`);
      } catch (copyError) {
        if (fs.existsSync(target) && !hasSkill(target)) { try { fs.rmSync(target, { recursive: true, force: true }); } catch { /* left for check-stack-skills to report */ } }
        throw copyError;
      }
    }
  } finally { fs.rmSync(staging, { recursive: true, force: true }); }
}

export function installStackSkills(root, skills, { force = false, dryRun = false, stacksDir = STACKS_DIR, fill = {}, drafts, config = configOf(root) } = {}) {
  const packs = new Map(loadPacks(stacksDir).map((p) => [p.skill, p]));
  const skillsDir = path.join(root, skillsHome(root, config));
  const unknown = skills.filter((s) => !packs.has(s));
  const installed = []; const skipped = []; const filled = []; const unfilled = []; const errors = []; const stackSkills = {};
  let shim = false;
  const draftNames = drafts && fs.existsSync(drafts)
    ? fs.readdirSync(drafts, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [];

  for (const name of skills.filter((s) => packs.has(s))) {
    const pack = packs.get(name);
    const target = path.join(skillsDir, name);
    if (hasSkill(target) && !force) skipped.push({ skill: name, reason: 'exists; pass --force to replace it' });
    else {
      if (!dryRun) placeDir((d) => { copyDir(pack.dir, d); if (localizeDir(d)) shim = true; addPaths(d, pack, skillFolders(config, name)); writeMarker(d, pack); }, target);
      installed.push({ skill: name, path: path.relative(root, target), from: 'pack' });
    }
    for (const g of pack.globs || []) (stackSkills[g] ||= []).includes(name) || stackSkills[g].push(name);
  }
  for (const name of draftNames) {
    const from = path.join(drafts, name); const target = path.join(skillsDir, name);
    if (!hasSkill(from)) { errors.push(`draft ${name} has no SKILL.md`); continue; }
    if (hasSkill(target) && !force) { skipped.push({ skill: name, reason: 'exists; pass --force to replace it' }); continue; }
    if (!dryRun) placeDir((d) => { copyDir(from, d); if (localizeDir(d)) shim = true; }, target);
    installed.push({ skill: name, path: path.relative(root, target), from: 'draft' });
  }
  for (const [name, body] of Object.entries(fill)) {
    const file = path.join(skillsDir, name, 'SKILL.md');
    if (!fs.existsSync(file)) {
      if (dryRun && installed.some((i) => i.skill === name)) filled.push(name);
      else errors.push(`--fill names ${name}, which is not installed`);
      continue;
    }
    const md = fs.readFileSync(file, 'utf8');
    const next = fillThisProject(md, body);
    if (next === null) { errors.push(`${name}/SKILL.md has no "## This project" section`); continue; }
    if (!dryRun) fs.writeFileSync(file, next);
    filled.push(name);
  }
  if (!dryRun) {
    // The rewritten commands need the shim; agents-block writes it too, but a setup may install skills first.
    if (shim) writeShim(root);
    for (const i of installed) {
      const md = fs.readFileSync(path.join(skillsDir, i.skill, 'SKILL.md'), 'utf8');
      if (PLACEHOLDER.test(md)) unfilled.push(i.skill);
    }
    if (drafts && draftNames.length && !errors.length && draftNames.every((n) => installed.some((i) => i.skill === n) || skipped.some((s) => s.skill === n))) {
      fs.rmSync(drafts, { recursive: true, force: true });
    }
  }
  return { root, installed, skipped, unknown, filled, unfilled, errors, stackSkills, dryRun };
}

// The mirrors whose source is the folder the skills were written to get their copies refreshed at once, so the
// mirror check in push.mjs never finds them behind: .claude/skills -> .agents/skills (for Codex and Gemini CLI), or
// .agents/skills -> .claude/skills when the project writes its skills in .agents/skills.
export function mirrorSkills(root) {
  try {
    const { config } = loadConfig(root);
    const home = skillsHome(root, config);
    const own = mirrors(config).filter((m) => normDir(m.from) === home);
    return own.length ? syncMirror(root, { ...config, mirror: own }) : [];
  } catch { return []; }
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['force', 'dry-run', 'json', 'update', 'repath']);
  const skills = list(flags.skills);
  const stacksDir = flags.stacks || STACKS_DIR;
  if (flags.repath) {
    const root = path.resolve(flags.root || findProjectRoot());
    const r = repathStackSkills(root, { stacksDir, dryRun: !!flags['dry-run'] });
    if (!flags['dry-run'] && r.length) mirrorSkills(root);
    if (flags.json) console.log(JSON.stringify({ repathed: r, dryRun: !!flags['dry-run'] }, null, 2));
    else if (!r.length) console.log('Every installed pack skill already loads only where stackSkills maps it.');
    else for (const u of r) console.log(`${flags['dry-run'] ? 'would narrow' : 'narrowed'} ${u.skill} to ${u.paths.join(', ')}`);
    process.exit(0);
  }
  if (flags.update) {
    const root = path.resolve(flags.root || findProjectRoot());
    const r = updateStackSkills(root, { skills, dryRun: !!flags['dry-run'], stacksDir });
    if (!flags['dry-run'] && r.length) mirrorSkills(root);
    if (flags.json) console.log(JSON.stringify({ updated: r, dryRun: !!flags['dry-run'] }, null, 2));
    else if (!r.length) console.log('Every installed pack skill matches the plugin\'s pack.');
    else for (const u of r) console.log(`${flags['dry-run'] ? 'would update' : 'updated'} ${u.skill} from ${u.pack}; kept its "This project" section${u.kept.length ? ` and ${u.kept.join(', ')}` : ''}`);
    process.exit(0);
  }
  if (!skills.length && !flags.fill && !flags.drafts) {
    console.error('Pass --skills with the packs the person accepted (e.g. --skills working-in-nx,working-in-angular), --fill with the "This project" text, or --drafts with skills written from scratch. Available packs: ' + loadPacks(stacksDir).map((p) => p.skill).join(', '));
    process.exit(2);
  }
  const root = path.resolve(flags.root || findProjectRoot());
  let fill = {};
  if (flags.fill) {
    try { fill = JSON.parse(fs.readFileSync(path.resolve(root, flags.fill), 'utf8')); }
    catch (e) { console.error(`Cannot read --fill ${flags.fill}: ${e.message}`); process.exit(1); }
  }
  const drafts = flags.drafts ? path.resolve(root, flags.drafts) : undefined;
  const r = installStackSkills(root, skills, { force: !!flags.force, dryRun: !!flags['dry-run'], stacksDir, fill, drafts });
  if (!r.dryRun && (r.installed.length || r.filled.length)) mirrorSkills(root);
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else {
    for (const i of r.installed) console.log(`${r.dryRun ? 'would install' : 'installed'} ${i.skill} -> ${i.path}`);
    for (const s of r.skipped) console.log(`skipped ${s.skill}: ${s.reason}`);
    for (const f of r.filled) console.log(`${r.dryRun ? 'would fill' : 'filled'} "This project" in ${f}`);
    for (const u of r.unknown) console.log(`unknown pack: ${u}`);
    for (const e of r.errors) console.log(`error: ${e}`);
    for (const u of r.unfilled) console.log(`still has setup placeholders: ${u} (pass --fill with its "This project" text)`);
    if (Object.keys(r.stackSkills).length) {
      console.log('Suggested stackSkills (merge into .zero-friction/config.json, narrowing globs to the project\'s folders):');
      console.log(JSON.stringify(r.stackSkills, null, 2));
    }
  }
  if (r.unknown.length || r.errors.length) process.exit(1);
  if (r.unfilled.length) process.exit(3);
}
