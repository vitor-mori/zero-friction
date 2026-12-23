#!/usr/bin/env node
// Prints the slot and ports of the current worktree (slot 0 in the main checkout). A linked worktree with no
// .zf-slot (made before the plugin or by hand) gets a free slot now, instead of sharing the main checkout's ports.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, gitRoot } from '../lib/config.mjs';
import { portsFor, writeSlot } from '../lib/worktrees.mjs';
import { tryGit } from '../lib/run.mjs';

export function currentPorts(cwd = process.cwd()) {
  const top = gitRoot(cwd) || cwd;
  const f = path.join(top, '.zf-slot');
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const { config } = loadConfig(cwd);
  const common = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], top);
  const linked = fs.existsSync(path.join(top, '.git')) && fs.statSync(path.join(top, '.git')).isFile();
  if (linked && common) return writeSlot(path.dirname(common), top, config, { adopted: true });
  return { slot: 0, ports: portsFor(0, config.worktree?.portBase, config.worktree?.portsPerSlot) };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const p = currentPorts();
  console.log(flags.json ? JSON.stringify(p) : `slot ${p.slot}: storybook ${p.ports.storybook}, app ${p.ports.app}, e2e ${p.ports.e2e}`);
}
