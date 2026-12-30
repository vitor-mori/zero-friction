#!/usr/bin/env node
// What was already decided or done about something, before asking the person: the project's decision records (ADRs,
// paths.decisions), specs (paths.specs), the open delivery plans and their block files, CHANGES/CHANGELOG/RELEASE-
// SUMMARY files, the backlog, and the last commits' messages. A question another session already answered, or a step
// it already did, is read there instead of asked again (a session once asked whether twenty Java types should be
// public, which an ADR from the day before had decided).
//
// Usage: decided.mjs <term...> [--json] [--max 40] [--visibility]
//   prints each place a term appears: file:line and the line (commits as commit <sha> <subject>); exit 0 found, 1 none.
//   --visibility: in decisions and specs, only lines that name the term in code form and speak of visibility or API.
// Terms are matched whole-word, case-insensitive; a term of two letters or fewer is ignored.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { tryGit } from '../lib/run.mjs';

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.nx', '.angular']);

function walkMd(dir, out = [], depth = 0, cap = Infinity) {
  if (depth > 6 || out.length >= cap || !fs.existsSync(dir)) return out;
  let st; try { st = fs.statSync(dir); } catch { return out; }
  if (st.isFile()) { if (/\.(md|mdx|txt|ya?ml)$/i.test(dir)) out.push(dir); return out; }
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (out.length >= cap) break;
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkMd(p, out, depth + 1, cap);
    else if (/\.(md|mdx|txt|ya?ml)$/i.test(e.name)) out.push(p);
  }
  return out;
}

// The places to look, from the config, with the kind of each: [{ kind, dir }].
export function sources(root, config = {}) {
  const p = config.paths || {};
  const list = [
    { kind: 'decision', dir: p.decisions || 'docs/adr' },
    { kind: 'spec', dir: p.specs || 'docs/specs' },
    { kind: 'delivery', dir: '.zero-friction/deliveries' },
    { kind: 'backlog', dir: p.backlog || 'docs/backlog' },
  ];
  for (const proj of config.projects || []) if (proj.path) for (const f of ['CHANGES.md', 'CHANGELOG.md', 'RELEASE-SUMMARY.md', 'docs/adr']) list.push({ kind: f.includes('adr') ? 'decision' : 'record', dir: path.posix.join(proj.path, f) });
  for (const f of ['CHANGES.md', 'CHANGELOG.md', 'RELEASE-SUMMARY.md', 'openspec']) list.push({ kind: f === 'openspec' ? 'spec' : 'record', dir: f });
  const seen = new Set();
  return list.filter((s) => { const k = path.normalize(s.dir); if (seen.has(k)) return false; seen.add(k); return fs.existsSync(path.join(root, s.dir)); });
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A line that speaks of visibility or API, in English or Portuguese.
const VISIBILITY = /\b(?:visibility|visible|api|public|publicly|exposed?|exposes|exposing)\b|p[uú]blic[oa]s?\b|visibilidade|\bexp(?:or|ost[oa]s?|õe)\b/i;

// Whether the line names `term` in code form: inside backticks, called (`term(`), or qualified (`Type.term`,
// `term.member`). A word in a sentence ("the relay can send a message") names no Java member.
export function inCodeForm(line, term) {
  const t = escape(term);
  const word = new RegExp(`(?<![\\w])${t}(?![\\w])`, 'i');
  for (const m of String(line).matchAll(/`([^`]+)`/g)) if (word.test(m[1])) return true;
  return new RegExp(`(?<![\\w])${t}\\s*\\(|[\\w)]\\.${t}(?![\\w])|(?<![\\w.])${t}\\.\\w`, 'i').test(line);
}

// [{ kind, file, line, text, term }] for every line naming a term, decisions first; commits last.
// visibility: a decision or spec line counts only when it names the term in code form (inCodeForm) and speaks of
// visibility or API (VISIBILITY), as records/java-visibility.mjs asks: "the relay can send a message and get the key"
// once read as the decision that Relay, send and get are public. exclude: paths (repository-relative) whose decision
// and spec lines do not count, the ones the branch itself added or changed. maxFiles and budgetMs bound the reading
// (the exit gate looks up the names of a turn's questions on every stop that ends asking): what was read by then counts.
export function findDecided(root, terms, { config = {}, max = 40, commits = 200, visibility = false, exclude = null, maxFiles = Infinity, budgetMs = Infinity } = {}) {
  const words = [...new Set(terms.map((t) => String(t).trim()).filter((t) => t.length > 2))];
  if (!words.length) return [];
  const rx = new RegExp(`(?<![\\w])(${words.map(escape).join('|')})(?![\\w])`, 'i');
  const rxAll = new RegExp(rx.source, 'gi');
  const hits = [];
  const skip = exclude ? new Set([...exclude].map((f) => String(f).replace(/\\/g, '/'))) : null;
  const until = Date.now() + budgetMs;
  let read = 0;
  for (const s of sources(root, config)) {
    const strict = s.kind === 'decision' || s.kind === 'spec';
    if (read >= maxFiles || Date.now() > until) break;
    for (const f of walkMd(path.join(root, s.dir), [], 0, maxFiles - read)) {
      if (Date.now() > until) break;
      read++;
      const rel = path.relative(root, f).split(path.sep).join('/');
      if (strict && skip?.has(rel)) continue;
      let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
      if (text.length > 2e6) continue;
      text.split(/\r?\n/).forEach((l, i) => {
        if (strict && visibility && !VISIBILITY.test(l)) return;
        for (const term of new Set([...l.matchAll(rxAll)].map((m) => m[1]))) {
          if (strict && visibility && !inCodeForm(l, term)) continue;
          hits.push({ kind: s.kind, file: rel, line: i + 1, text: l.trim().slice(0, 200), term });
        }
      });
    }
  }
  const log = tryGit(['log', `-${commits}`, '--format=%h%x09%s%x09%b%x1e'], root) || '';
  for (const entry of log.split('\x1e')) {
    const [sha, subject = '', body = ''] = entry.trim().split('\t');
    if (!sha) continue;
    const m = `${subject} ${body}`.match(rx);
    if (m) hits.push({ kind: 'commit', file: `commit ${sha}`, line: 0, text: subject.slice(0, 200), term: m[1] });
  }
  const order = { decision: 0, spec: 1, delivery: 2, record: 3, backlog: 4, commit: 5 };
  return hits.sort((a, b) => order[a.kind] - order[b.kind]).slice(0, max);
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'visibility']);
  if (!_.length) { console.error('Usage: decided.mjs <term...> [--json] [--max 40] [--visibility]'); process.exit(2); }
  let root = process.cwd(); let config = {};
  try { ({ root, config } = loadConfig()); } catch {}
  const hits = findDecided(root, _, { config, max: Number(flags.max) || 40, visibility: !!flags.visibility });
  if (flags.json) console.log(JSON.stringify(hits, null, 2));
  else if (!hits.length) console.log(`Nothing recorded about ${_.join(', ')} in decisions, specs, deliveries, changelogs, backlog or the last commits.`);
  else { const seen = new Set(); for (const h of hits) { const k = `${h.file}:${h.line}`; if (seen.has(k)) continue; seen.add(k); console.log(`${h.kind}: ${h.line ? k : h.file}: ${h.text}`); } }
  process.exit(hits.length ? 0 : 1);
}
