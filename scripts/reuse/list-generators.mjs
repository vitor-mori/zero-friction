#!/usr/bin/env node
// Lists the code generators and scaffolding scripts a project has, one line each, so an agent runs them
// instead of writing the same kind of file by hand. Sources, in order: the config's `generators`
// registry, Nx local plugins (generators.json) and nx.json defaults, Angular CLI, Plop, Turborepo,
// mason bricks, JHipster, Gradle tasks and package.json scripts whose name says they generate.
// Usage: list.mjs [--json] [--for <file>]   (--for keeps the ones that apply to that file's project)
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, generatorsFor, effectiveProject, projectFor } from '../lib/config.mjs';

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'target', '.nx', '.angular', '.dart_tool', '.gradle', '.zero-friction', '.claude']);
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

function findFiles(root, test, max = 4) {
  const out = [];
  const walk = (d, depth) => {
    if (depth > max) return;
    let entries; try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (SKIP.has(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1); else if (test(e.name, p)) out.push(p);
    }
  };
  walk(root, 0);
  return out.sort();
}

const rel = (root, p) => path.relative(root, p).split(path.sep).join('/') || '.';
const runner = (root) => (fs.existsSync(path.join(root, 'pnpm-lock.yaml')) ? 'pnpm' : fs.existsSync(path.join(root, 'yarn.lock')) ? 'yarn' : 'npx');
const exec = (root) => { const r = runner(root); return r === 'npx' ? 'npx' : `${r} exec`; };

export function detectGenerators(root, config) {
  const out = [];
  const add = (g) => { if (!out.some((x) => x.command === g.command)) out.push(g); };
  for (const g of config?.generators || []) add({ name: g.name, command: g.command, creates: g.creates || [], source: 'config', ...(g.project ? { project: g.project } : {}), ...(g.dryRun ? { dryRun: g.dryRun } : {}) });
  for (const p of config?.projects || []) for (const g of p.generators || []) add({ name: g.name, command: g.command, creates: g.creates || [], source: 'config', project: p.name });

  const nxJson = readJson(path.join(root, 'nx.json'));
  if (nxJson) {
    for (const f of findFiles(root, (n) => n === 'generators.json')) {
      const pkg = readJson(path.join(path.dirname(f), 'package.json'));
      const collection = pkg?.name || rel(root, path.dirname(f));
      for (const [name, def] of Object.entries(readJson(f)?.generators || {})) {
        add({ name, command: `${exec(root)} nx g ${collection}:${name}`, dryRun: '--dry-run', source: `nx local plugin ${rel(root, f)}`, description: def?.description || '' });
      }
    }
    for (const [gen, opts] of Object.entries(nxJson.generators || {})) {
      add({ name: gen, command: `${exec(root)} nx g ${gen}`, dryRun: '--dry-run', source: 'nx.json generator defaults', description: `defaults: ${JSON.stringify(opts)}` });
    }
    add({ name: 'nx plugins', command: `${exec(root)} nx list`, source: 'nx', description: 'lists installed plugins; `nx list <plugin>` lists its generators' });
  } else if (fs.existsSync(path.join(root, 'angular.json'))) {
    add({ name: 'angular', command: `${exec(root)} ng generate <schematic> <name>`, dryRun: '--dry-run', source: 'angular.json', description: 'component, service, directive, pipe, guard...; defaults in angular.json schematics' });
  }
  for (const f of findFiles(root, (n) => /^plopfile\.(c|m)?(j|t)s$/.test(n), 2)) {
    for (const m of readText(f).matchAll(/setGenerator\(\s*['"`]([^'"`]+)['"`]/g)) add({ name: m[1], command: `${exec(root)} plop ${m[1]}`, source: rel(root, f) });
  }
  for (const f of findFiles(root, (n, p) => /^config\.(c|m)?(j|t)s$/.test(n) && /turbo[\\/]generators/.test(p), 4)) {
    for (const m of readText(f).matchAll(/setGenerator\(\s*['"`]([^'"`]+)['"`]/g)) add({ name: m[1], command: `${exec(root)} turbo gen ${m[1]}`, source: rel(root, f) });
  }
  const mason = readText(path.join(root, 'mason.yaml'));
  if (mason) {
    const bricks = /bricks:\s*\n((?:\s+.+\n?)+)/.exec(mason)?.[1] || '';
    for (const m of bricks.matchAll(/^\s{2}([\w-]+):/gm)) add({ name: m[1], command: `mason make ${m[1]}`, source: 'mason.yaml' });
  }
  if (fs.existsSync(path.join(root, '.yo-rc.json')) && readText(path.join(root, '.yo-rc.json')).includes('generator-jhipster')) {
    add({ name: 'jhipster entity', command: 'npx jhipster entity <Name>', source: '.yo-rc.json' });
  }
  for (const f of findFiles(root, (n) => /^build\.gradle(\.kts)?$/.test(n), 3)) {
    for (const m of readText(f).matchAll(/tasks\.register(?:<[^>]+>)?\(\s*["']((?:gen|generate|new|scaffold)[\w-]*)["']/gi)) {
      add({ name: m[1], command: `./gradlew ${path.dirname(rel(root, f)) === '.' ? '' : `:${path.dirname(rel(root, f)).replace(/\//g, ':')}:`}${m[1]}`, source: rel(root, f) });
    }
  }
  const pkg = readJson(path.join(root, 'package.json'));
  for (const [name, cmd] of Object.entries(pkg?.scripts || {})) {
    if (/^(gen|generate|new|scaffold|plop|make)([:\-_].*)?$/i.test(name)) add({ name, command: `${runner(root) === 'npx' ? 'npm' : runner(root)} run ${name}`, source: 'package.json scripts', description: cmd });
  }
  return out;
}

export function forFile(root, config, list, file) {
  const r = path.relative(root, path.resolve(root, file)).split(path.sep).join('/');
  const project = effectiveProject(config, projectFor(config, r));
  const own = new Set(generatorsFor(config, project).map((g) => g.command));
  return list.filter((g) => g.source !== 'config' || own.has(g.command));
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const loaded = loadConfig(flags.root || process.cwd());
  const root = typeof flags.root === 'string' ? path.resolve(flags.root) : loaded.root;
  const { config } = loaded;
  let list = detectGenerators(root, config);
  if (typeof flags.for === 'string') list = forFile(root, config, list, flags.for);
  if (flags.json) { console.log(JSON.stringify(list, null, 2)); process.exit(0); }
  if (!list.length) { console.log('No generators found. Repeated file shapes are candidates for one (extracting-generators).'); process.exit(0); }
  for (const g of list) console.log(`- ${g.name}: ${g.command}${g.dryRun ? ` (preview: ${g.dryRun})` : ''}${g.creates?.length ? ` creates ${g.creates.join(', ')}` : ''}${g.description ? ` - ${g.description}` : ''} [${g.source}]`);
}
