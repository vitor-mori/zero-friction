#!/usr/bin/env node
// Prints the slot and ports of the current worktree (slot 0 in the main checkout). A linked worktree with no
// .zf-slot (made before the plugin or by hand) gets a free slot now, instead of sharing the main checkout's ports.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, gitRoot } from '../lib/config.mjs';
import { portsOf, testPortsOf, writeSlot, fillPorts, playgroundUrl } from '../lib/worktrees.mjs';
import { tryGit } from '../lib/run.mjs';

// The slot comes from .zf-slot; its ports are computed again from the current config, so a service added to
// worktree.ports after the worktree was made still gets its port.
export function currentPorts(cwd = process.cwd()) {
  const top = gitRoot(cwd) || cwd;
  const f = path.join(top, '.zf-slot');
  const { config } = loadConfig(cwd);
  if (fs.existsSync(f)) { const s = JSON.parse(fs.readFileSync(f, 'utf8')); return { ...s, ports: portsOf(s.slot, config) }; }
  const common = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], top);
  const linked = fs.existsSync(path.join(top, '.git')) && fs.statSync(path.join(top, '.git')).isFile();
  if (linked && common) return writeSlot(path.dirname(common), top, config, { adopted: true });
  return { slot: 0, ports: portsOf(0, config) };
}

// The URLs of this slot: Storybook (ui.storybookUrl, {port} = the storybook service) and each playground.
export function currentUrls(cwd = process.cwd(), ports = currentPorts(cwd).ports) {
  const { config } = loadConfig(cwd);
  const urls = {};
  if (config.ui?.storybookUrl || Number.isInteger(ports.storybook)) urls.storybook = fillPorts(config.ui?.storybookUrl || 'http://localhost:{port}', ports, 'storybook');
  for (const p of config.ui?.playgrounds || []) if (p.name && p.url) { try { urls[p.name] = playgroundUrl(config, p.name, ports); } catch (e) { urls[p.name] = `(${e.message})`; } }
  return urls;
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const p = currentPorts();
  const urls = currentUrls(process.cwd(), p.ports);
  const testPorts = testPortsOf(p.slot, loadConfig().config);
  if (flags.json) console.log(JSON.stringify({ ...p, urls, testPorts }));
  else {
    console.log(`slot ${p.slot}: ${Object.entries(p.ports).filter(([k]) => k !== 'range').map(([k, v]) => `${k} ${v}`).join(', ')}`);
    console.log(`test runs: ${Object.entries(testPorts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    for (const [k, v] of Object.entries(urls)) console.log(`${k}: ${v}`);
  }
}
