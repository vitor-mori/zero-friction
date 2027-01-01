#!/usr/bin/env node
// What setup has to know beyond the stack packs: the stack parts no pack covers (each with the dimensions and the
// known caveats to research), the protocols, databases and AI APIs in use, the connections found (design, CI, cloud,
// observability, agent files, MCP servers, git host) and the ones missing that the briefing should ask about.
// Read-only. The signals live in detect-context/signals.json.
//
//   node detect-context.mjs [--root <dir>] [--scan] [--json]
//
// Exit 0 always; an empty folder reports `empty: true` and the questions setup asks to research the project's goal.
// Outside a git repository with no zero-friction config, only the folder's own files are read and `warning` says so
// (a home or downloads folder would otherwise be walked whole); --scan reads it all anyway. `truncated` is true when
// the file list stopped at its limit (root files are always in it).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot } from '../lib/config.mjs';
import { matches } from '../lib/glob.mjs';
import { spawnSync } from 'node:child_process';
import { listFiles, gitTop, MAX_FILES } from './detect-stacks.mjs';
import { MARKER } from './install-stack-skills.mjs';
import { manifests, lookup, read } from './detect-context/manifests.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SIGNALS = path.join(HERE, 'detect-context', 'signals.json');
const MAX_TEXT_FILES = 3000;
const ROOT_MANIFEST = /^(package\.json|go\.mod|go\.work|Cargo\.toml|pyproject\.toml|requirements[^/]*\.txt|Pipfile|setup\.py|pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|pubspec\.yaml|Gemfile|composer\.json|mix\.exs|[^/]+\.(sln|csproj)|nx\.json|Makefile|Dockerfile)$/;
const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|py|go|rs|java|kt|kts|cs|rb|php|ex|exs|dart|swift|c|cc|cpp|h)$/;

// Which dimensions each kind of stack part is held against (setting-up-projects, references/unlisted-stacks.md).
export const DIMENSIONS = {
  frontend: ['performance', 'accessibility', 'ui-ux', 'security', 'cost', 'observability', 'dev-speed', 'ai-tooling'],
  mobile: ['performance', 'accessibility', 'ui-ux', 'security', 'cost', 'observability', 'dev-speed', 'ai-tooling'],
  desktop: ['performance', 'accessibility', 'ui-ux', 'security', 'dev-speed', 'ai-tooling'],
  backend: ['performance', 'security', 'cost', 'observability', 'dev-speed', 'ai-tooling'],
  runtime: ['performance', 'security', 'dev-speed'],
};

export function loadSignals(file = SIGNALS) { return JSON.parse(fs.readFileSync(file, 'utf8')).entries; }

function hits(entry, ctx) {
  const out = [];
  // For a protocol, use in the code says more than a dependency that may be a leftover, so it is listed first.
  const textFirst = entry.area === 'protocol';
  const texts = () => { for (const rule of entry.text || []) {
    const rx = new RegExp(rule.pattern, 'm');
    const f = ctx.files.filter((x) => matches(rule.files, x)).slice(0, MAX_TEXT_FILES).find((x) => rx.test(read(ctx.root, x)));
    if (f) out.push(`${f} matches /${rule.pattern}/`);
  } };
  if (textFirst) texts();
  for (const kind of ['npm', 'py', 'go', 'cargo', 'gem', 'composer', 'nuget', 'pub', 'mix', 'compose']) {
    for (const name of entry[kind] || []) { const h = lookup(ctx.m[kind], name, kind); if (h) out.push(`${kind === 'compose' ? 'image' : 'dependency'} ${h[0]} in ${h[1]}`); }
  }
  for (const coord of entry.jvm || []) { const t = ctx.m.jvm.find((x) => x.text.includes(coord)); if (t) out.push(`${coord} in ${t.file}`); }
  for (const g of entry.files || []) { const f = ctx.files.find((x) => matches(g, x)); if (f) out.push(`file ${f}`); }
  if (!textFirst) texts();
  return [...new Set(out)];
}

// Hosts the plugin's PR, pipeline and issue scripts reach; any other is reported with `supported: false`.
export const SUPPORTED_HOSTS = ['github', 'gitlab', 'bitbucket'];
// The remote through git itself (in a worktree .git is a file, and the remote may not be named origin): origin's url,
// else the first remote `git remote -v` lists.
export function gitHost(root) {
  const git = (args) => { const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : ''; };
  const url = git(['config', '--get', 'remote.origin.url']) || (/^\S+\s+(\S+)/m.exec(git(['remote', '-v'])) || [])[1];
  if (!url) return null;
  const host = /github\.com/.test(url) ? 'github' : /gitlab/.test(url) ? 'gitlab' : /bitbucket\.org/.test(url) ? 'bitbucket' : /dev\.azure\.com|visualstudio\.com/.test(url) ? 'azure-devops' : 'other';
  return { host, url: url.replace(/\/\/[^@/]+@/, '//'), supported: SUPPORTED_HOSTS.includes(host) };
}

function mcpServers(root) {
  const out = [];
  for (const f of ['.mcp.json', '.cursor/mcp.json', '.vscode/mcp.json']) {
    try { const j = JSON.parse(read(root, f)); for (const name of Object.keys(j.mcpServers || j.servers || {})) out.push({ name, file: f }); } catch { /* none */ }
  }
  return out;
}

// What the briefing asks about because nothing was found for it. Each one is a question with the reason it matters.
export function missingConnections(found, { empty }) {
  const has = (pred) => found.some(pred);
  const ui = has((e) => e.area === 'stack' && ['frontend', 'mobile', 'desktop'].includes(e.kind));
  const server = has((e) => e.area === 'stack' && e.kind === 'backend') || has((e) => e.area === 'protocol' && ['http', 'rpc', 'graphql'].includes(e.kind));
  const db = has((e) => e.area === 'database' && e.kind !== 'orm');
  const out = [];
  if (empty) return [{ id: 'goal', ask: 'What is the project for, who uses it and on which devices', why: 'an empty folder has nothing to read; the stack, protocols and database are researched from the goal' }];
  if (ui && !has((e) => e.area === 'connection' && e.kind === 'design')) out.push({ id: 'design-system', ask: 'Is there a design system or a Figma file to follow (and may I connect the Figma MCP server)', why: 'screens built without the design source drift from it and get redone' });
  const contractFile = has((e) => ['rest', 'grpc', 'graphql'].includes(e.id) && e.signals.some((s) => s.startsWith('file ')));
  // FastAPI, springdoc, @nestjs/swagger and the like serve the OpenAPI document themselves; the question is then
  // whether to commit it, not where it is.
  const generated = found.some((e) => e.id === 'rest' && e.signals.some((s) => /fastapi|springdoc|@nestjs\/swagger|@fastify\/swagger|swagger-ui-express/.test(s)));
  if (server && !contractFile) out.push(generated
    ? { id: 'api-contract', ask: 'Commit the OpenAPI document the framework already generates, so a change can be checked for breaking callers', why: 'the served document changes with the code and nobody sees the diff; a committed copy makes breaking changes show in review' }
    : { id: 'api-contract', ask: 'Where does the API contract live (OpenAPI or Swagger file or URL, .proto, GraphQL schema), or should one be generated from the code', why: 'a contract lets agents check breaking changes and generate clients instead of guessing' });
  if (!has((e) => e.id === 'ci')) out.push({ id: 'ci', ask: 'Which CI runs this project, if any', why: 'checks that run only on one machine are skipped; the pipeline guide and the PR watch need it' });
  if (db && !has((e) => e.id === 'orm') && !found.migrations) out.push({ id: 'migrations', ask: 'How does the schema change (a migration tool, or by hand)', why: 'schema changes by hand are the change most likely to take production down' });
  if (server && !has((e) => e.id === 'observability')) out.push({ id: 'observability', ask: 'Where do logs, errors and metrics go in production (Sentry, Grafana, Datadog, the cloud console)', why: 'a fix for a production bug starts from what the logs show, and their MCP server can read them' });
  else if (ui && !has((e) => e.id === 'observability')) out.push({ id: 'observability', ask: 'Where do errors in the browser or app go in production (Sentry or similar), if anywhere', why: 'errors on the person\'s device vanish unless something reports them' });
  if (server && !has((e) => e.area === 'connection' && e.kind === 'cloud')) out.push({ id: 'hosting', ask: 'Where does it run (cloud, serverless, own servers) and who pays the bill', why: 'cost and performance advice depend on how it is billed' });
  if (has((e) => e.area === 'ai' && e.kind === 'llm')) out.push({ id: 'ai-evals', ask: 'How are the AI features measured today (evals, a test set, nothing yet), and which model and monthly budget', why: 'a prompt or model change without evals is a guess, and token cost grows with traffic' });
  return out;
}

export function detectContext(root, { signals = loadSignals(), scan = false } = {}) {
  // Outside git, with no config and no manifest at the top, the folder may be a home or downloads folder: its own
  // files are read, its subfolders are not.
  const guarded = !scan && !gitTop(root) && !fs.existsSync(path.join(root, '.zero-friction', 'config.json'))
    && !listFiles(root, { maxDepth: 0 }).some((f) => ROOT_MANIFEST.test(f));
  const subfolders = guarded ? (() => { try { return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).length; } catch { return 0; } })() : 0;
  const partial = guarded && subfolders > 0;
  const files = listFiles(root, partial ? { maxDepth: 0 } : {});
  const ctx = { root, files, m: manifests(root, files) };
  const found = [];
  for (const e of signals) {
    const s = hits(e, ctx);
    if (s.length) found.push({ id: e.id, label: e.label, area: e.area, kind: e.kind, pack: e.pack || null, seeds: e.seeds || [], signals: s });
  }
  const sources = files.filter((f) => SOURCE.test(f) && !f.startsWith('.')).length;
  const empty = sources === 0 && !files.some((f) => /(^|\/)(package\.json|go\.mod|Cargo\.toml|pyproject\.toml|pom\.xml|build\.gradle(\.kts)?|pubspec\.yaml|Gemfile|composer\.json)$/.test(f));
  found.migrations = files.some((f) => /(^|\/)(migrations?|db\/migrate|db\/changelog|Migrations)\//.test(f));
  const installed = (skill) => fs.existsSync(path.join(root, '.claude', 'skills', skill, 'SKILL.md'));
  const stackParts = found.filter((e) => e.area === 'stack').map((e) => ({ ...e, dimensions: DIMENSIONS[e.kind] || DIMENSIONS.runtime, installed: e.pack ? installed(e.pack) : null }));
  // The project's own skills: the plugin's packs installed there (their folder holds the pack marker) cover only what
  // their pack names, so they never count as covering an unlisted part.
  const projectSkills = (() => { try { return fs.readdirSync(path.join(root, '.claude', 'skills')).filter((n) => fs.existsSync(path.join(root, '.claude', 'skills', n, 'SKILL.md')) && !fs.existsSync(path.join(root, '.claude', 'skills', n, MARKER))); } catch { return []; } })();
  // An unlisted part is covered by a project skill whose name or description names it (written by an earlier setup).
  const coveredByProject = (e) => projectSkills.find((n) => {
    const words = e.label.toLowerCase().split(/[^a-z0-9.+#-]+/).filter((w) => w.length > 2 && !['and', 'the', 'server', 'http', 'components', 'web'].includes(w));
    const text = `${n} ${read(root, `.claude/skills/${n}/SKILL.md`).slice(0, 1200)}`.toLowerCase();
    return words.some((w) => new RegExp(`(^|[^a-z])${w.replace(/[.+#]/g, '\\$&')}([^a-z]|$)`).test(text));
  }) || null;
  for (const p of stackParts) if (!p.pack) p.projectSkill = coveredByProject(p);
  const pick = (area) => found.filter((e) => e.area === area).map(({ id, label, kind, pack, seeds, signals }) => ({ id, label, kind, pack, seeds, signals }));
  const connections = pick('connection');
  const result = {
    root, scanned: files.length, truncated: files.length >= MAX_FILES, empty: empty && !partial,
    ...(partial ? { partial: true, warning: `Not a git repository, no zero-friction config and no project manifest at the top: only the files at the top of this folder were read, not its ${subfolders} subfolder(s). Check that this is the project folder (git init it, or open the right one); pass --scan to read every file here anyway.` } : {}),
    stackParts,
    unlisted: stackParts.filter((p) => !p.pack).map((p) => p.id),
    withoutSkill: stackParts.filter((p) => !p.pack && !p.projectSkill).map((p) => p.id),
    protocols: pick('protocol'),
    databases: pick('database'),
    ai: pick('ai'),
    connections,
    gitHost: gitHost(root),
    mcpServers: mcpServers(root),
    missing: missingConnections(found, { empty }),
    domainPacks: [...new Set(found.map((e) => e.pack).filter((p) => p && !stackParts.some((s) => s.pack === p)))].sort(),
  };
  if (result.gitHost && !result.gitHost.supported) result.limitations = [`git host ${result.gitHost.host} (${result.gitHost.url}): the plugin has no PR, pipeline or issue scripts for it, so deliveries work as a delivery branch pushed with git, and PRs are opened by hand`];
  if (!result.gitHost && !empty) result.missing.push({ id: 'git-host', ask: 'Which git host will hold the repository (GitHub, GitLab, Bitbucket, Azure DevOps)', why: 'pull requests, pipelines and issue links depend on it' });
  return result;
}

function text(r) {
  const out = [];
  if (r.warning) out.push(`warning: ${r.warning}`);
  if (r.truncated) out.push(`Only the first ${r.scanned} files were read (limit reached); root manifests are included.`);
  if (r.empty) out.push('Empty project: no source files or manifests. Research the goal before proposing a stack.');
  for (const p of r.stackParts) out.push(`stack ${p.id} (${p.label})${p.pack ? ` → pack ${p.pack}${p.installed ? ', installed' : ''}` : p.projectSkill ? ` → project skill ${p.projectSkill}` : ' → no pack: research it and write a skill'}${p.seeds.length ? `; caveats to check first: ${p.seeds.join('; ')}` : ''}`);
  for (const [area, word] of [['protocols', 'protocol'], ['databases', 'database'], ['ai', 'ai']]) for (const e of r[area]) out.push(`${word} ${e.id} (${e.label})${e.pack ? ` → ${e.pack}` : ''}: ${e.signals[0]}`);
  for (const e of r.connections) out.push(`connection ${e.id} (${e.label}): ${e.signals[0]}`);
  if (r.gitHost) out.push(`git host ${r.gitHost.host}${r.gitHost.supported ? '' : ' (not supported by the plugin\'s scripts)'}`);
  for (const l of r.limitations || []) out.push(`limitation: ${l}`);
  for (const s of r.mcpServers) out.push(`MCP server ${s.name} in ${s.file}`);
  for (const m of r.missing) out.push(`missing ${m.id}: ask "${m.ask}" (${m.why})`);
  return out.join('\n') || 'Nothing found.';
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json', 'scan']);
  const r = detectContext(path.resolve(flags.root || findProjectRoot()), { scan: !!flags.scan });
  console.log(flags.json ? JSON.stringify(r, null, 2) : text(r));
}
