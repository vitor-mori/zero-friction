#!/usr/bin/env node
// Friction feedback: the improvements a project made to its own flow, kept in .zero-friction/friction-feedback.md,
// and the sending of the generalizable ones to the plugin's repository as one issue.
//
//   send-feedback.mjs record --pattern <text> --piece <text> --where <path> --scope local|generalizable [--json]
//   send-feedback.mjs pending [--json]                      generalizable items not sent yet
//   send-feedback.mjs send --items FF-1,FF-2 --title <t> --body-file <f> [--repo owner/name] [--json]
//        gh signed in: opens the issue and marks the items (exit 0).
//        otherwise: prints what the GitHub MCP's create_issue needs and a prefilled link; marks nothing (exit 3).
//   send-feedback.mjs mark --items FF-1 (--url <issue url> | --link <prefilled link>)
//
// The body is the text the person approved; this script never builds it from the items, so nothing the
// person did not see leaves the machine.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, list, isMain } from '../lib/args.mjs';
import { findProjectRoot } from '../lib/config.mjs';
import { spawnCmd } from '../lib/run.mjs';

export const DEFAULT_REPO = 'vitor-mori/zero-friction';
const HEADER = '# Friction feedback\n\nImprovements made to this project\'s flow. Generalizable items can be sent to the plugin\'s repository with `send-feedback.mjs` after the person approves the agnostic text.\n';
const FIELDS = ['Pattern', 'Piece', 'Where', 'Scope', 'Sent'];

const today = () => new Date().toISOString().slice(0, 10);
const oneLine = (s) => String(s ?? '').replace(/\s*\n\s*/g, ' ').trim();

export function parseFeedback(text) {
  const items = [];
  for (const block of text.replace(/\r\n/g, '\n').split(/^## /m).slice(1)) {
    const m = /^(FF-\d+):\s*(.*)$/m.exec(block);
    if (!m) continue;
    const item = { id: m[1], title: m[2].trim() };
    for (const f of FIELDS) item[f.toLowerCase()] = (new RegExp(`^- ${f}:\\s*(.*)$`, 'm').exec(block) || [])[1]?.trim() ?? '';
    items.push(item);
  }
  return items;
}

function render(items) {
  return HEADER + items.map((i) => `\n## ${i.id}: ${i.title}\n${FIELDS.map((f) => `- ${f}: ${i[f.toLowerCase()]}`).join('\n')}\n`).join('');
}

export function issueLink(repo, title, body, max = 7000) {
  const make = (b) => `https://github.com/${repo}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(b)}`;
  let b = body; let link = make(b);
  while (link.length > max && b.length > 0) { b = b.slice(0, Math.max(0, b.length - Math.ceil((link.length - max) / 3) - 50)); link = make(`${b}\n\n(truncated: paste the rest from the approved text)`); }
  return link;
}

// ZF_GH (a stand-in gh for the plugin's tests) counts only with ZF_TEST=1: a variable left in a shell must not pick the
// program that files the issue.
function gh(args) {
  const bin = (process.env.ZF_TEST === '1' && process.env.ZF_GH) || 'gh';
  const r = /\.(mjs|js)$/.test(bin)
    ? spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' })
    : spawnCmd(bin, args, { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || r.error?.message || '').trim() };
}

function fail(msg) { console.error(msg); process.exit(1); }

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  const root = findProjectRoot(process.cwd());
  const file = path.join(root, '.zero-friction', 'friction-feedback.md');
  const items = fs.existsSync(file) ? parseFeedback(fs.readFileSync(file, 'utf8')) : [];
  const save = () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, render(items)); };
  const pick = () => {
    const ids = list(flags.items);
    if (!ids.length) fail('Pass --items FF-1,FF-2.');
    return ids.map((id) => items.find((i) => i.id === id) || fail(`No item ${id} in ${path.relative(root, file)}.`));
  };
  const out = (obj, text) => console.log(flags.json ? JSON.stringify(obj) : text);

  switch (_[0]) {
    case 'record': {
      for (const k of ['pattern', 'piece', 'where', 'scope']) if (!flags[k] || flags[k] === true) fail(`Missing --${k}.`);
      if (!['local', 'generalizable'].includes(flags.scope)) fail('--scope must be local or generalizable.');
      const n = items.reduce((m, i) => Math.max(m, Number(i.id.slice(3))), 0) + 1;
      const item = { id: `FF-${n}`, title: oneLine(flags.title && flags.title !== true ? flags.title : flags.pattern).slice(0, 80), pattern: oneLine(flags.pattern), piece: oneLine(flags.piece), where: oneLine(flags.where), scope: flags.scope, sent: 'no' };
      items.push(item); save();
      out(item, `Recorded ${item.id} (${item.scope}).`);
      break;
    }
    case 'pending': {
      const p = items.filter((i) => i.scope === 'generalizable' && i.sent === 'no');
      out(p, p.length ? p.map((i) => `${i.id}: ${i.title}`).join('\n') : 'Nothing to send.');
      break;
    }
    case 'send': {
      const chosen = pick();
      for (const i of chosen) {
        if (i.scope !== 'generalizable') fail(`${i.id} is local; only generalizable items go to the plugin.`);
        if (i.sent !== 'no') fail(`${i.id} was already sent: ${i.sent}`);
      }
      if (!flags.title || flags.title === true || !flags['body-file']) fail('Pass --title and --body-file with the text the person approved.');
      const repo = flags.repo && flags.repo !== true ? flags.repo : DEFAULT_REPO;
      const bodyFile = path.resolve(flags['body-file']);
      const body = fs.readFileSync(bodyFile, 'utf8').trim();
      if (gh(['auth', 'status']).ok) {
        const r = gh(['issue', 'create', '--repo', repo, '--title', flags.title, '--body-file', bodyFile]);
        if (!r.ok) fail(`gh issue create failed: ${r.err}`);
        const url = r.out.split('\n').pop();
        for (const i of chosen) i.sent = `${today()} ${url}`;
        save();
        out({ via: 'gh', url, items: chosen.map((i) => i.id) }, `Opened ${url}; marked ${chosen.map((i) => i.id).join(', ')}.`);
        break;
      }
      const [owner, name] = repo.split('/');
      const link = issueLink(repo, flags.title, body);
      out({ via: 'mcp-or-link', mcp: { owner, repo: name, title: flags.title, body }, link, items: chosen.map((i) => i.id) },
        `gh is not available or not signed in. Open the issue with the GitHub MCP (create_issue on ${repo}) and run "mark --url <issue url>", or give the person this link and run "mark --link":\n${link}`);
      process.exit(3);
    }
    case 'mark': {
      const chosen = pick();
      const url = flags.url && flags.url !== true ? flags.url : null;
      const link = flags.link && flags.link !== true ? flags.link : null;
      if (!url && !link) fail('Pass --url <issue url> or --link <prefilled link>.');
      for (const i of chosen) i.sent = url ? `${today()} ${url}` : `link given ${today()} ${link}`;
      save();
      out({ items: chosen.map((i) => i.id), sent: chosen[0].sent }, `Marked ${chosen.map((i) => i.id).join(', ')}.`);
      break;
    }
    default:
      fail('Usage: send-feedback.mjs record|pending|send|mark (see the header of this file).');
  }
}
