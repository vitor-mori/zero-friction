#!/usr/bin/env node
// Prints the slot and ports of the current worktree (slot 0 in the main checkout).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, gitRoot } from '../lib/config.mjs';
import { portsFor } from '../hooks/worktree-create.mjs';

export function currentPorts(cwd = process.cwd()) {
  const top = gitRoot(cwd) || cwd;
  const f = path.join(top, '.zf-slot');
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const { config } = loadConfig(cwd);
  return { slot: 0, ports: portsFor(0, config.worktree?.portBase, config.worktree?.portsPerSlot) };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const p = currentPorts();
  console.log(flags.json ? JSON.stringify(p) : `slot ${p.slot}: storybook ${p.ports.storybook}, app ${p.ports.app}, e2e ${p.ports.e2e}`);
}
