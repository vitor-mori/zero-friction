#!/usr/bin/env node
// Where a component or package the work wants to reuse lives, and so what to do when it almost fits:
//   workspace     a package or component of this repository: grow it (a new input or variant), after the person's yes
//   organization  a package from another repository of the same organization (reuse.orgScopes: npm scopes such as
//                 @acme, or repository addresses such as bitbucket.org/acme), or a tag one of its installed packages
//                 declares: an issue there, drafted by the project's reuse.requestSkill when it has one (a skill for
//                 the team's tracker, say), else in the reply, filed only on the person's yes, and a decision record
//                 for the gap and its workaround offered until the issue lands
//   external      any other package: a small workaround named as one, and an issue drafted for its maintainers
// A delivery once drew chips by hand next to the library's own and built a menu from nothing next to its options list.
// Usage: component-home.mjs <package | tag> [--json]. Exit 0 with the answer; 2 without an argument.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { tryGit } from '../lib/run.mjs';

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// The names of the repository's own packages (every committed package.json outside node_modules).
export function workspacePackages(root) {
  const files = (tryGit(['ls-files', '--', '*package.json', ':(exclude,glob)**/node_modules/**'], root) || '').split('\n').filter((f) => f && path.posix.basename(f) === 'package.json');
  return files.filter((f) => !/(^|\/)node_modules\//.test(f)).map((f) => ({ name: readJson(path.join(root, f))?.name, file: f })).filter((p) => p.name);
}

// The repository address a dependency declares, read from node_modules when it is installed.
function repositoryOf(root, pkg) {
  const j = readJson(path.join(root, 'node_modules', ...pkg.split('/'), 'package.json'));
  const r = j?.repository;
  return typeof r === 'string' ? r : r?.url || '';
}

// An npm scope (@acme) matches a package name in it; a repository address (bitbucket.org/acme) matches a repository
// field at a path boundary, in any of its forms (https, git+ssh://git@host/org, git@host:org).
export function matchesOrg(value, scopes) {
  const v = String(value || '').replace(/^(git\+)?(ssh|https?|git):\/\//, '').replace(/^[^@/]+@/, '').replace(/^([^/:]+):/, '$1/');
  return scopes.some((s) => {
    if (!s) return false;
    if (s.startsWith('@')) return String(value).startsWith(`${s.replace(/\/$/, '')}/`);
    const scope = s.replace(/^(https?:\/\/)?/, '').replace(/\/$/, '');
    return v === scope || v.startsWith(`${scope}/`) || v.startsWith(`${scope}.git`);
  });
}

// The dependencies the workspace's manifests declare (names only).
function declaredDeps(root) {
  const names = new Set();
  for (const p of workspacePackages(root)) {
    const j = readJson(path.join(root, p.file)) || {};
    for (const k of ['dependencies', 'devDependencies', 'peerDependencies']) for (const n of Object.keys(j[k] || {})) names.add(n);
  }
  const top = readJson(path.join(root, 'package.json')) || {};
  for (const k of ['dependencies', 'devDependencies', 'peerDependencies']) for (const n of Object.keys(top[k] || {})) names.add(n);
  return [...names];
}

// The installed package (among the organization's own, by reuse.orgScopes) whose files declare a tag. Bounded: the
// script files of each package, a few thousand at most.
function packageDeclaring(root, tag, scopes) {
  const quoted = new RegExp(`['"\`]${tag.replace(/[-]/g, '\\-')}['"\`]`);
  for (const name of declaredDeps(root).filter((n) => matchesOrg(n, scopes) || matchesOrg(repositoryOf(root, n), scopes))) {
    const dir = path.join(root, 'node_modules', ...name.split('/'));
    const stack = [dir]; let seen = 0;
    while (stack.length && seen < 4000) {
      const d = stack.pop();
      let entries = [];
      try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) { if (e.name !== 'node_modules') stack.push(f); continue; }
        if (!/\.(mjs|js|cjs)$/.test(e.name)) continue;
        seen++;
        try { if (quoted.test(fs.readFileSync(f, 'utf8'))) return name; } catch {}
      }
    }
  }
  return null;
}

export function componentHome(root, config = {}, ref) {
  const scopes = config.reuse?.orgScopes || [];
  const skill = config.reuse?.requestSkill || '';
  const own = workspacePackages(root).find((p) => p.name === ref);
  // A tag (mk-chip) declared in this repository.
  const tagFile = !own && /^[a-z][a-z0-9]*-[a-z0-9-]+$/.test(ref)
    ? (tryGit(['grep', '-l', '-I', '--untracked', '-E', `(selector:[[:space:]]*|customElements\\.define\\([[:space:]]*|@customElement\\([[:space:]]*)['"\`]${ref}['"\`]`, '--', '*.ts', '*.js', '*.mjs', ':(exclude,glob)**/node_modules/**'], root) || '').split('\n').filter(Boolean)[0]
    : null;
  if (own || tagFile) return { ref, home: 'workspace', where: own ? own.file : tagFile, next: 'use it; when it lacks what is needed, ask the person in one question whether it should grow (a new input or variant), with your recommendation, and do not draw a copy meanwhile' };
  // A name like forms-kit can be a package or a tag: an installed or declared package wins.
  const installed = !!readJson(path.join(root, 'node_modules', ...ref.split('/'), 'package.json')) || declaredDeps(root).includes(ref);
  const isTag = /^[a-z][a-z0-9]*-[a-z0-9-]+$/.test(ref) && !installed;
  const pkg = isTag ? packageDeclaring(root, ref, scopes) : ref;
  const repo = pkg ? repositoryOf(root, pkg) : '';
  if (pkg && (matchesOrg(pkg, scopes) || (repo && matchesOrg(repo, scopes)))) {
    return { ref, home: 'organization', package: pkg, where: repo || pkg, requestSkill: skill || null,
      next: `use it as it is; draft the issue for what is missing there (${skill ? `the ${skill} skill drafts it` : 'in your reply'}) and file it only on the person's yes; offer a decision record (recording-decisions) for the gap and its workaround, written after their yes, until the issue lands` };
  }
  if (isTag) return { ref, home: 'unknown', where: '', next: 'the tag is declared neither in this repository nor in an installed package of reuse.orgScopes: run again with the package it comes from' };
  if (!scopes.length && !repo) return { ref, home: 'unknown', where: '', next: 'not found in this repository, and reuse.orgScopes is empty: ask the person once which organization scopes are their own, and record them in reuse.orgScopes' };
  return { ref, home: 'external', where: repo || ref, next: 'a small workaround in the project\'s own code, named as one in a comment and in the report, and an issue drafted for its maintainers' };
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  if (!_[0]) { console.error('Usage: component-home.mjs <package | tag> [--json]'); process.exit(2); }
  const { root, config } = loadConfig();
  const r = componentHome(root, config, _[0]);
  console.log(flags.json ? JSON.stringify(r) : `${r.ref}: ${r.home}${r.where ? ` (${r.where})` : ''}. Next: ${r.next}.`);
}
