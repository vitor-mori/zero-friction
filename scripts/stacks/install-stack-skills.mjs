#!/usr/bin/env node
// Copies the chosen stack packs into the project's .claude/skills/ and prints the suggested stackSkills map.
// Usage: install-stack-skills.mjs --skills working-in-nx,working-in-angular [--root <dir>] [--force] [--dry-run] [--json]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { findProjectRoot } from '../lib/config.mjs';
import { loadPacks, STACKS_DIR } from './detect-stacks.mjs';

const SKIP_FILES = new Set(['stack.json']);

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (SKIP_FILES.has(e.name)) continue;
    const a = path.join(from, e.name); const b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
  }
}

export function installStackSkills(root, skills, { force = false, dryRun = false, stacksDir = STACKS_DIR } = {}) {
  const packs = new Map(loadPacks(stacksDir).map((p) => [p.skill, p]));
  const unknown = skills.filter((s) => !packs.has(s));
  const installed = []; const skipped = []; const stackSkills = {};
  for (const name of skills.filter((s) => packs.has(s))) {
    const pack = packs.get(name);
    const target = path.join(root, '.claude', 'skills', name);
    if (fs.existsSync(target) && !force) skipped.push({ skill: name, reason: 'exists; pass --force to replace it' });
    else {
      if (!dryRun) { if (force) fs.rmSync(target, { recursive: true, force: true }); copyDir(pack.dir, target); }
      installed.push({ skill: name, path: path.relative(root, target) });
    }
    for (const g of pack.globs || []) (stackSkills[g] ||= []).includes(name) || stackSkills[g].push(name);
  }
  return { root, installed, skipped, unknown, stackSkills, dryRun };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['force', 'dry-run', 'json']);
  const skills = list(flags.skills);
  if (!skills.length) {
    console.error('Pass --skills with the packs the person accepted, e.g. --skills working-in-nx,working-in-angular. Available: ' + loadPacks(flags.stacks || STACKS_DIR).map((p) => p.skill).join(', '));
    process.exit(2);
  }
  const r = installStackSkills(path.resolve(flags.root || findProjectRoot()), skills, { force: !!flags.force, dryRun: !!flags['dry-run'], stacksDir: flags.stacks || STACKS_DIR });
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else {
    for (const i of r.installed) console.log(`${r.dryRun ? 'would install' : 'installed'} ${i.skill} -> ${i.path}`);
    for (const s of r.skipped) console.log(`skipped ${s.skill}: ${s.reason}`);
    for (const u of r.unknown) console.log(`unknown pack: ${u}`);
    console.log('Suggested stackSkills (merge into .zero-friction/config.json, narrowing globs to the project\'s folders):');
    console.log(JSON.stringify(r.stackSkills, null, 2));
  }
  if (r.unknown.length) process.exit(1);
}
