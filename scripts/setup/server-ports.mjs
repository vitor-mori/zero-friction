#!/usr/bin/env node
// Playground and Storybook start commands that never pass {port}, for checking-health. Such a server listens on its
// default port in every worktree, so the second worktree's server collides with the main checkout's (or answers for
// it). Each is named with the exact edit: for an Nx target, --port={port} appended; for a package script, the flag
// passed through the package manager. A URL with a fixed port gets {port} in its place.
// With linked worktrees on the disk it is a finding (exit 1); with none yet, a note (the first one will collide).
// Usage: server-ports.mjs [--json]
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig } from '../lib/config.mjs';
import { allCheckouts } from '../lib/worktree-paths.mjs';

const PORT = /\{port(:[\w-]+)?\}/;

// The start command with the port passed, as the tool running it takes it.
export function withPort(start) {
  const s = String(start || '').trim();
  if (/(^|[\s;&|])(?:(?:npx|pnpx|bunx)\s+|(?:pnpm|yarn|bun|npm)\s+(?:exec\s+)?)?nx(?:\.cmd)?\s/.test(s)) return `${s} --port={port}`;
  if (/(^|\s)npm\s+(run|run-script|start)\b/.test(s)) return `${s}${/\s--(\s|$)/.test(s) ? '' : ' --'} --port={port}`;
  if (/(^|\s)storybook\s+dev\b/.test(s)) return `${s} -p {port}`;
  return `${s} --port={port}`;
}

// A URL with its written port replaced by {port}; '' when it has {port} or no port of its own.
export function urlWithPort(url) {
  if (!url || PORT.test(url)) return '';
  const m = String(url).match(/^(https?:\/\/[^/:]+):(\d+)(.*)$/i);
  return m ? `${m[1]}:{port}${m[3]}` : '';
}

// [{ kind, name, field, start, fix, url, urlFix }] for each playground or Storybook whose start (and env) never name
// {port}. A unit with no start command is checking-health's other row, not this one.
export function serverPorts(config = {}) {
  const ui = config.ui || {};
  const out = [];
  const check = (kind, name, field, start, env, url, urlField) => {
    if (!start || PORT.test(`${start} ${Object.values(env || {}).join(' ')}`)) return;
    const urlFix = urlWithPort(url);
    out.push({ kind, name, field, start, fix: withPort(start), ...(urlFix ? { urlField, url, urlFix } : {}) });
  };
  (ui.playgrounds || []).forEach((p, i) => check('playground', p.name || `#${i}`, `ui.playgrounds[${i}].start`, p.start, p.env, p.url, `ui.playgrounds[${i}].url`));
  check('storybook', 'storybook', 'ui.storybookStart', ui.storybookStart, {}, ui.storybookUrl, 'ui.storybookUrl');
  return out;
}

// { linked, findings, notes }: findings while linked worktrees exist, notes before the first one.
export function serverPortCheck(root, config, { checkouts = () => allCheckouts(root) } = {}) {
  let linked = 0;
  try { linked = Math.max(0, checkouts().length - 1); } catch {}
  const items = serverPorts(config);
  return { linked, findings: linked ? items : [], notes: linked ? [] : items };
}

const line = (x) => `${x.kind} ${x.name}: its start never passes {port}, so every worktree's ${x.kind} listens on the same default port. Edit ${x.field}: \`${x.start}\` → \`${x.fix}\`${x.urlFix ? `, and ${x.urlField}: \`${x.url}\` → \`${x.urlFix}\`` : ''}`;

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json']);
  let loaded;
  try { loaded = loadConfig(flags.root || process.cwd()); } catch (e) { console.error(`error: ${e.message}`); process.exit(2); }
  const r = serverPortCheck(loaded.root, loaded.config);
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else if (!r.findings.length && !r.notes.length) console.log('Every playground and Storybook start passes {port}.');
  else console.log([...r.findings.map((x) => `finding (${r.linked} linked worktree(s)): ${line(x)}.`), ...r.notes.map((x) => `note (no linked worktree yet; the first one collides): ${line(x)}.`)].join('\n'));
  process.exit(r.findings.length ? 1 : 0);
}
