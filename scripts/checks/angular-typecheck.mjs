#!/usr/bin/env node
// Whether the type check a session runs on an Angular project also checks its templates. Template type errors come
// only from the Angular compiler (ngtsc, run by `ng build`, `nx run <project>:build` or `ngc`), on a tsconfig that
// holds the project's components and its angularCompilerOptions: the build's own tsconfig (tsconfig.lib.json,
// tsconfig.app.json). `tsc` in any form (`tsc --noEmit`, `tsc -b`, the `typecheck` target @nx/js/typescript infers:
// `tsc --build --emitDeclarationOnly` or `tsc -p <tsconfig> --noEmit`, nx.dev read 2026-12-30, Nx 24) never reads a
// template, and `ngc` on a solution tsconfig (`"files": []` with references), on a spec tsconfig or with
// `strictTemplates: false` checks other files or only the top level of each expression. strictTemplates is on by
// default in Angular 22 (angular.dev/reference/configs/angular-compiler-options, read 2026-12-30); the v20 docs give
// no default and set it only through `ng new --strict`, so an older project may have it off. A session once passed a
// type check that skipped the templates and called the change verified; the build found the template's type error.
//
// For each Angular project (angular.json, or an Nx project.json whose build runs an Angular builder) it reads the
// project's `typecheck` target and the config's commands.affectedChecks, and says for each whether it reaches the
// templates, with the command that does: `ngc -p <the build's tsconfig> --noEmit`, which takes tsc's options
// (angular.dev, Angular compiler options, "ngc ... wrapper around tsc").
//
// Usage: angular-typecheck.mjs [--json]          exit 1 when a type check misses the templates
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { tryGit } from '../lib/run.mjs';
import { parseJsonc } from '../lib/jsonc.mjs';

const readJson = (file) => { try { return parseJsonc(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const ANGULAR_BUILD = /@angular-devkit\/build-angular|@angular\/build|@nx\/angular|@nrwl\/angular|ng-packagr/;

// The Angular projects of the workspace: { name, root, tsConfig, typecheck } (tsConfig: the build's tsconfig, relative
// to the repository; typecheck: the commands of the project's own typecheck target, or null).
export function angularProjects(root) {
  const out = [];
  const ng = readJson(path.join(root, 'angular.json'));
  for (const [name, p] of Object.entries(ng?.projects || {})) {
    const build = p.architect?.build || p.targets?.build;
    if (!build || !ANGULAR_BUILD.test(String(build.builder || build.executor || ''))) continue;
    out.push({ name, root: p.root || '', tsConfig: build.options?.tsConfig || '', typecheck: targetCommands(p.architect?.typecheck || p.targets?.typecheck) });
  }
  const files = (tryGit(['ls-files', '--', '*project.json'], root) || '').split('\n').filter((f) => /(^|\/)project\.json$/.test(f));
  for (const f of files.slice(0, 500)) {
    const p = readJson(path.join(root, f));
    const build = p?.targets?.build;
    if (!build || !ANGULAR_BUILD.test(String(build.executor || ''))) continue;
    const dir = path.posix.dirname(f) === '.' ? '' : path.posix.dirname(f);
    out.push({ name: p.name || path.posix.basename(dir), root: dir, tsConfig: build.options?.tsConfig || '', typecheck: targetCommands(p.targets?.typecheck) });
  }
  return out;
}

function targetCommands(t) {
  if (!t) return null;
  const o = t.options || {};
  const cmds = [o.command, ...(Array.isArray(o.commands) ? o.commands.map((c) => (typeof c === 'string' ? c : c?.command)) : [])].filter(Boolean);
  if (cmds.length) return cmds;
  const ex = String(t.executor || t.builder || '');
  return ex ? [`(${ex})`] : null;
}

// A tsconfig with its `extends` chain merged: { files, include, references, angular } or null.
export function readTsconfig(root, rel, depth = 0) {
  const file = path.resolve(root, rel);
  const own = readJson(file);
  if (!own || depth > 5) return own ? { files: own.files, include: own.include, references: own.references, angular: own.angularCompilerOptions || {} } : null;
  let base = { files: undefined, include: undefined, references: undefined, angular: {} };
  for (const ext of [].concat(own.extends || [])) {
    if (typeof ext !== 'string' || !ext.startsWith('.')) continue;
    const b = readTsconfig(root, path.relative(root, path.resolve(path.dirname(file), ext.endsWith('.json') ? ext : `${ext}.json`)), depth + 1);
    if (b) base = { ...base, ...b, angular: { ...base.angular, ...b.angular } };
  }
  return { files: own.files ?? base.files, include: own.include ?? base.include, references: own.references, angular: { ...base.angular, ...(own.angularCompilerOptions || {}) } };
}

// Whether one command type-checks the project's templates, and why: { templates: bool, why }.
export function classify(root, cmd, project) {
  const c = String(cmd);
  const ngc = c.search(/(?<![\w-])ngc(?![\w-])/);
  if (ngc >= 0) {
    // The -p of ngc itself, not of a command before it (`tsc -p a.json && ngc -p b.json`).
    const after = c.slice(ngc).split(/&&|\|\||;|\|/)[0];
    const m = after.match(/(?<![\w-])(?:-p|--project)[ =]+("?)([^\s"]+)\1/);
    const rel = m ? m[2] : 'tsconfig.json';
    const at = [path.posix.join(project.root || '', rel), rel].find((r) => fs.existsSync(path.join(root, r))) || rel;
    const t = readTsconfig(root, at);
    if (!t) return { templates: false, why: `ngc reads ${at}, which does not exist` };
    if (Array.isArray(t.files) && !t.files.length && !(t.include || []).length) return { templates: false, why: `ngc reads ${at}, a solution tsconfig with no files of its own (only references)` };
    if (/\.spec\.json$|tsconfig\.spec/.test(at)) return { templates: false, why: `ngc reads ${at}, the tests' tsconfig, not the build's` };
    if (t.angular.strictTemplates === false) return { templates: false, why: `${at} sets strictTemplates: false, so only the top level of each template expression is checked` };
    return { templates: true, why: `ngc on ${at}` };
  }
  if (/(?<![\w-])(ng|nx)(?![\w-])[^|;&]*(?<![\w-])build(?![\w-])|:build(?![\w-])/.test(c)) return { templates: true, why: 'the Angular build compiles the templates' };
  if (/(?<![\w-])(tsc|vue-tsc)(?![\w-])|@nx\/js:tsc|tsc-alias/.test(c)) return { templates: false, why: 'tsc never reads an Angular template' };
  return { templates: null, why: 'not a type check this script knows' };
}

// The type checks of the Angular projects: [{ project, where, command, templates, why, fix }].
export function templateChecks(root, config = {}) {
  const projects = angularProjects(root);
  if (!projects.length) return [];
  const nx = readJson(path.join(root, 'nx.json'));
  const inferred = (nx?.plugins || []).some((p) => (typeof p === 'string' ? p : p?.plugin) === '@nx/js/typescript' && (typeof p === 'string' || p?.options?.typecheck !== false));
  const fix = (p) => `ngc -p ${path.posix.join(p.root || '.', p.tsConfig ? path.posix.basename(p.tsConfig) : 'tsconfig.lib.json')} --noEmit${p.tsConfig ? '' : ' (the tsconfig the build uses)'}, as the project's typecheck target (cached, nx:run-commands) or the affected type check; the build in fullCheck stays`;
  const out = [];
  const affected = [config.commands?.affectedChecks || [], ...(config.projects || []).map((p) => p.commands?.affectedChecks || [])].flat().filter(Boolean);
  for (const p of projects) {
    const cmds = p.typecheck || (inferred ? ['tsc --build --emitDeclarationOnly (inferred by @nx/js/typescript)'] : []);
    // A target that runs several commands reaches the templates when one of them does: the others check what the
    // build's tsconfig leaves out (tsconfig.spec.json, the Storybook tsconfig).
    const judged = cmds.map((cmd) => ({ cmd, k: classify(root, cmd, p) })).filter((x) => x.k.templates !== null);
    const reaching = judged.find((x) => x.k.templates);
    for (const { cmd, k } of reaching ? [reaching] : judged) {
      out.push({ project: p.name, where: 'typecheck target', command: cmd, templates: k.templates, why: k.why, ...(k.templates ? {} : { fix: fix(p) }) });
    }
  }
  for (const cmd of affected) {
    const names = /(?<![\w-])typecheck(?![\w-])/.test(cmd) ? out.filter((o) => o.where === 'typecheck target') : [];
    if (names.length) {
      const miss = names.filter((o) => !o.templates);
      out.push({ project: '(affectedChecks)', where: 'affectedChecks', command: cmd, templates: !miss.length, why: miss.length ? `runs the typecheck target, which misses templates in ${miss.map((o) => o.project).join(', ')}` : 'runs typecheck targets that check templates', ...(miss.length ? { fix: 'fix those projects\' typecheck targets (above)' } : {}) });
      continue;
    }
    const k = classify(root, cmd, { root: '' });
    if (k.templates === null) continue;
    out.push({ project: '(affectedChecks)', where: 'affectedChecks', command: cmd, templates: k.templates, why: k.why, ...(k.templates ? {} : { fix: fix(projects[0]) }) });
  }
  return out;
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  const { root, config } = loadConfig();
  const items = templateChecks(root, config);
  const miss = items.filter((i) => i.templates === false);
  if (flags.json) console.log(JSON.stringify({ items }, null, 2));
  else if (!items.length) console.log('No Angular project, or no type check to read.');
  else console.log(items.map((i) => `${i.templates ? 'ok     ' : 'misses '} ${i.project} ${i.where}: ${i.command} — ${i.why}${i.fix ? `\n        fix: ${i.fix}` : ''}`).join('\n'));
  process.exit(miss.length ? 1 : 0);
}
