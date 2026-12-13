#!/usr/bin/env node
// Writes the project's stack skills into .claude/skills/ and prints the suggested stackSkills map.
// Setup runs this through Bash because Claude Code asks for approval before its own Write and Edit
// tools change files under .claude/, and with nobody there to approve (claude -p) those writes fail.
//
// Usage: install-stack-skills.mjs [--skills <packs>] [--fill <file.json>] [--drafts <dir>] [--root <dir>] [--force] [--dry-run] [--json]
//   --skills  packs the person accepted, copied from the plugin's stacks/ folder
//   --fill    JSON { "<skill>": "<markdown>" }: the body of each skill's "## This project" section
//   --drafts  folder with one subfolder per skill written from scratch (each with a SKILL.md); it is removed once all are installed
// Exit codes: 0 done, 1 unknown pack or bad input, 3 installed but a "This project" placeholder is still unfilled.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { findProjectRoot } from '../lib/config.mjs';
import { loadPacks, STACKS_DIR } from './detect-stacks.mjs';

const SKIP_FILES = new Set(['stack.json']);
export const PLACEHOLDER = /<!--\s*setup:/;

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

export function installStackSkills(root, skills, { force = false, dryRun = false, stacksDir = STACKS_DIR, fill = {}, drafts } = {}) {
  const packs = new Map(loadPacks(stacksDir).map((p) => [p.skill, p]));
  const skillsDir = path.join(root, '.claude', 'skills');
  const unknown = skills.filter((s) => !packs.has(s));
  const installed = []; const skipped = []; const filled = []; const unfilled = []; const errors = []; const stackSkills = {};
  const draftNames = drafts && fs.existsSync(drafts)
    ? fs.readdirSync(drafts, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [];

  for (const name of skills.filter((s) => packs.has(s))) {
    const pack = packs.get(name);
    const target = path.join(skillsDir, name);
    if (hasSkill(target) && !force) skipped.push({ skill: name, reason: 'exists; pass --force to replace it' });
    else {
      if (!dryRun) placeDir((d) => copyDir(pack.dir, d), target);
      installed.push({ skill: name, path: path.relative(root, target), from: 'pack' });
    }
    for (const g of pack.globs || []) (stackSkills[g] ||= []).includes(name) || stackSkills[g].push(name);
  }
  for (const name of draftNames) {
    const from = path.join(drafts, name); const target = path.join(skillsDir, name);
    if (!hasSkill(from)) { errors.push(`draft ${name} has no SKILL.md`); continue; }
    if (hasSkill(target) && !force) { skipped.push({ skill: name, reason: 'exists; pass --force to replace it' }); continue; }
    if (!dryRun) placeDir((d) => copyDir(from, d), target);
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

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['force', 'dry-run', 'json']);
  const skills = list(flags.skills);
  const stacksDir = flags.stacks || STACKS_DIR;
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
