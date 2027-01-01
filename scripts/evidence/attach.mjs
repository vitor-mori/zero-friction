#!/usr/bin/env node
// Sends a delivery's evidence (the files in its index.md and note.md) to the tracker issue and/or the PR, in
// one comment with the files attached, normally when the delivery is merged and the issue closes.
//   GitHub issue or PR: gh issue|pr comment --attach (gh 2.99 or newer; images and videos only).
//   Jira: REST (POST /rest/api/3/issue/<key>/attachments, then a comment), with the tracker token and account
//         email set in /plugin configure and tracker.url in the config. The token goes only over https, and only to
//         an Atlassian Cloud site (*.atlassian.net) or to the host of tracker.url in the person's own user file: the
//         project file, which anyone who pushes writes, never sends it elsewhere. Without the token, step `jira-mcp`: the
//         agent sends the note with the Atlassian MCP server, and the files with its uploadAttachmentToJiraIssue
//         tool when the server lists it (MCP v2; not checked here), else they are listed for the person.
//   Bitbucket PR: REST (POST .../pullrequests/<id>/comments) with the git host token and account email. Bitbucket's
//         API has no attachments on PR comments, so the comment carries the note and points to the tracker issue
//         when the files went there; otherwise the files are listed for the person.
//   Anything else: the note and the list of files, for the person to attach.
// Videos larger than evidence.maxUploadMB are shrunk with ffmpeg first. What was sent is recorded in the
// delivery (issue-updates.json, event merged, action evidence), so a rerun does not post twice.
// Posting is visible to other people: run it only after the person's yes; --dry-run shows the plan.
// Usage: attach.mjs --id <delivery> [--key <issue key>] [--pr <number|url>] [--to tracker|pr|both]
//                   [--prepend <file>] [--dry-run] [--again] [--json]
// Exit 0 done (or planned); 1 something could not be sent (the rest was); 2 bad usage or nothing to send.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs, isMain } from '../lib/args.mjs';
import { loadConfig, evidenceDir, evidenceKept, deliveryDir, trustedCredentialHost } from '../lib/config.mjs';
import { withCredentials } from '../lib/plugin-options.mjs';
import { evidenceSettings, buildNote, readIndex } from '../lib/evidence.mjs';
import { MEDIA, isVideo, shrinkArgs } from '../lib/video-script.mjs';
import { noteEntries, attachTargets } from './note.mjs';
import { readRecord, addRecord } from '../tracker/issue-updates.mjs';
import { hasFfmpeg, ffmpeg } from './audio.mjs';
import { client as bitbucketClient, repoOf as bitbucketRepo } from '../delivery/bitbucket.mjs';

export const GH_ATTACH_MIN = [2, 99, 0];

export function ghVersion(run = spawnSync) {
  const r = run('gh', ['--version'], { encoding: 'utf8' });
  const m = String(r.stdout || '').match(/gh version (\d+)\.(\d+)\.(\d+)/);
  return m ? m.slice(1).map(Number) : null;
}
export const atLeast = (v, min) => !!v && (v[0] - min[0] || v[1] - min[1] || v[2] - min[2]) >= 0;

// "owner/repo#12", "#12", "12" or an issue/PR URL -> { repo, number }.
export function githubRef(text) {
  const s = String(text || '').trim();
  const url = s.match(/github\.com\/([^/\s]+\/[^/\s]+)\/(?:issues|pull)\/(\d+)/);
  if (url) return { repo: url[1], number: url[2] };
  const full = s.match(/^([^/\s#]+\/[^/\s#]+)#(\d+)$/);
  if (full) return { repo: full[1], number: full[2] };
  const bare = s.match(/^#?(\d+)$/);
  return bare ? { repo: '', number: bare[1] } : null;
}

// The note as Atlassian Document Format: one paragraph per block of lines, line breaks kept.
export function adfFromText(text) {
  const blocks = String(text).trim().split(/\n{2,}/).filter(Boolean);
  return { type: 'doc', version: 1, content: blocks.map((b) => ({ type: 'paragraph', content: b.split('\n').flatMap((l, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...(l ? [{ type: 'text', text: l }] : [])]) })) };
}

// What to send where, without sending anything.
// `layers` (loadConfig's) says which hosts the person's own file trusts with the tracker token.
export function plan({ config, settings, targets, key, pr, files, env = withCredentials(process.env), gh = null, layers = [] }) {
  const steps = [];
  const media = files.filter((f) => MEDIA.test(f));
  const other = files.filter((f) => !MEDIA.test(f));
  for (const t of targets) {
    if (t === 'tracker') {
      const kind = config.tracker?.kind;
      if (kind === 'jira') {
        const site = (config.tracker?.url || '').replace(/\/$/, '');
        const creds = !!(env.ZF_TRACKER_TOKEN && env.ZF_API_USER);
        const trusted = site ? trustedCredentialHost(site, layers) : { ok: false };
        if (!key) steps.push({ target: 'tracker', method: 'manual', reason: 'no issue key' });
        else if (creds && site && trusted.ok) steps.push({ target: 'tracker', method: 'jira-rest', key, site, files });
        else if (creds && site) steps.push({ target: 'tracker', method: /atlassian|rovo|mcp/i.test(config.tracker?.connection || '') ? 'jira-mcp' : 'manual', key, files, reason: `the tracker token is not sent to ${site}: ${trusted.why}. For a self-hosted Jira, set tracker.url in your user file (config.mjs set tracker.url <url> --user)` });
        else if (/atlassian|rovo|mcp/i.test(config.tracker?.connection || '')) steps.push({ target: 'tracker', method: 'jira-mcp', key, files, tools: { comment: 'addOrEditJiraIssueComment', upload: 'uploadAttachmentToJiraIssue' }, reason: 'no tracker token: send the note with the Atlassian MCP server, and the files with uploadAttachmentToJiraIssue when the server lists it (MCP v2, through discover and executeWrite); otherwise list them for the person. The tracker token in /plugin configure lets this script send both' });
        else steps.push({ target: 'tracker', method: 'manual', key, files, reason: !site ? 'tracker.url is not set in the config (the Jira site, like https://<site>.atlassian.net)' : 'no tracker token: set the tracker token and account email in /plugin configure, or attach the files by hand; the note can still go as a comment' });
      } else if (kind === 'github') {
        const ref = githubRef(key);
        if (!ref) steps.push({ target: 'tracker', method: 'manual', reason: 'no issue number' });
        else if (!atLeast(gh, GH_ATTACH_MIN)) steps.push({ target: 'tracker', method: 'manual', key, files, reason: `gh ${GH_ATTACH_MIN.join('.')} or newer attaches files (${gh ? `this one is ${gh.join('.')}` : 'gh is not installed'}); update it, or attach by hand` });
        else steps.push({ target: 'tracker', method: 'gh', command: ['issue', 'comment', ref.number, ...(ref.repo ? ['-R', ref.repo] : [])], files: media, skipped: other });
      } else steps.push({ target: 'tracker', method: 'manual', key, files, reason: `attaching to ${kind || 'this tracker'} is done by hand` });
    }
    if (t === 'pr') {
      if (config.gitHost?.kind === 'bitbucket') {
        const id = String(pr || '').match(/(\d+)\/?$/)?.[1];
        const filesToTracker = steps.some((x) => x.target === 'tracker' && /rest|mcp|gh/.test(x.method));
        const creds = !!(env.ZF_GIT_HOST_TOKEN && env.ZF_API_USER);
        const files2 = filesToTracker ? [] : files;
        if (!id) steps.push({ target: 'pr', method: 'manual', files: files2, reason: 'no pull request id' });
        else steps.push({ target: 'pr', method: creds ? 'bitbucket-rest' : 'bitbucket-mcp', pr: id, files: files2, linkTracker: filesToTracker, tools: creds ? undefined : { comment: 'addBitbucketRepoPullRequestComment' },
          reason: `Bitbucket has no attachments on PR comments: ${filesToTracker ? 'the comment points to the tracker issue, where the files go' : 'the files are listed for the person'}${creds ? '' : '; no git host token, so the comment goes through the Atlassian MCP server (v2) when it lists Bitbucket tools'}` });
      } else if (config.gitHost?.kind !== 'github') steps.push({ target: 'pr', method: 'manual', files, reason: `attaching to a ${config.gitHost?.kind || 'git host'} pull request is done by hand` });
      else if (!atLeast(gh, GH_ATTACH_MIN)) steps.push({ target: 'pr', method: 'manual', files, reason: `gh ${GH_ATTACH_MIN.join('.')} or newer attaches files (${gh ? `this one is ${gh.join('.')}` : 'gh is not installed'})` });
      else {
        const ref = githubRef(pr);
        steps.push({ target: 'pr', method: 'gh', command: ['pr', 'comment', ...(ref ? [ref.number, ...(ref.repo ? ['-R', ref.repo] : [])] : [])], files: media, skipped: other });
      }
    }
  }
  return steps;
}

export async function jiraSend(step, note, env, fetchImpl = fetch) {
  if (!/^https:\/\//i.test(String(step.site || ''))) return { ok: false, sent: [], error: `the tracker token goes over https only (${step.site})` };
  const auth = `Basic ${Buffer.from(`${env.ZF_API_USER}:${env.ZF_TRACKER_TOKEN}`).toString('base64')}`;
  const sent = [];
  for (const f of step.files) {
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(f)]), path.basename(f));
    const r = await fetchImpl(`${step.site}/rest/api/3/issue/${encodeURIComponent(step.key)}/attachments`, { method: 'POST', headers: { Authorization: auth, 'X-Atlassian-Token': 'no-check', Accept: 'application/json' }, body: form });
    if (!r.ok) return { ok: false, sent, error: `Jira refused ${path.basename(f)} (HTTP ${r.status})` };
    sent.push(path.basename(f));
  }
  const c = await fetchImpl(`${step.site}/rest/api/3/issue/${encodeURIComponent(step.key)}/comment`, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ body: adfFromText(note) }) });
  return c.ok ? { ok: true, sent } : { ok: false, sent, error: `the files went, but Jira refused the comment (HTTP ${c.status})` };
}

function ghSend(step, noteFile) {
  const args = [...step.command, '--body-file', noteFile, ...step.files.flatMap((f) => ['--attach', f])];
  const r = spawnSync('gh', args, { encoding: 'utf8' });
  return r.status === 0 ? { ok: true, sent: step.files.map((f) => path.basename(f)), url: (r.stdout || '').trim() } : { ok: false, sent: [], error: (r.stderr || '').trim().split('\n').slice(-2).join(' ') };
}

// Files over the limit: videos are shrunk (up to twice); anything still over is left out and named.
export function fitFiles(files, maxMB, tmpDir, { ff = hasFfmpeg, run = ffmpeg } = {}) {
  const limit = maxMB * 1024 * 1024;
  const out = []; const left = []; const shrunk = [];
  for (const f of files) {
    if (fs.statSync(f).size <= limit) { out.push(f); continue; }
    if (isVideo(f) && !f.endsWith('.gif') && ff()) {
      let done = null;
      for (const level of [1, 2]) {
        const t = path.join(tmpDir, path.basename(f).replace(/\.\w+$/, '.mp4'));
        if (run(shrinkArgs(f, t, level)).ok && fs.statSync(t).size <= limit) { done = t; break; }
      }
      if (done) { out.push(done); shrunk.push(path.basename(f)); continue; }
    }
    left.push(path.basename(f));
  }
  return { files: out, left, shrunk };
}

// The PR comment on Bitbucket: the note, plus a line pointing to the tracker issue when the files went there.
export async function bitbucketSend(step, note, { key = '', root = process.cwd(), env = withCredentials(process.env), fetchImpl = fetch, where = bitbucketRepo(root) } = {}) {
  if (!where) return { ok: false, sent: [], error: 'origin is not a bitbucket.org remote' };
  const bb = bitbucketClient(where, env, fetchImpl);
  const body = step.linkTracker && key ? `${note.trim()}\n\nFiles: attached to ${key}.` : note;
  const c = await bb.comment(step.pr, body);
  return { ok: true, sent: [], url: c.url };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2), ['json', 'dry-run', 'again']);
  if (typeof flags.id !== 'string') { console.error('Usage: attach.mjs --id <delivery> [--key <KEY>] [--pr <n|url>] [--to tracker|pr|both] [--prepend <file>] [--dry-run] [--again] [--json]'); process.exit(2); }
  const { root, config, layers } = loadConfig();
  const settings = evidenceSettings(config);
  const dir = evidenceDir(root, config, flags.id);
  const entries = noteEntries(readIndex(dir), settings);
  if (!entries.length) { console.error(`No evidence listed in ${path.relative(root, dir)}/index.md.`); process.exit(2); }
  const noteFile = path.join(dir, 'note.md');
  let note = fs.existsSync(noteFile) ? fs.readFileSync(noteFile, 'utf8') : buildNote({ id: flags.id, entries, lang: config.languages?.specs });
  if (typeof flags.prepend === 'string' && fs.existsSync(flags.prepend)) note = `${fs.readFileSync(flags.prepend, 'utf8').trim()}\n\n${note}`;
  const targets = typeof flags.to === 'string' ? (flags.to === 'both' ? ['tracker', 'pr'] : [flags.to]) : attachTargets(config, settings);
  if (!targets.length) { console.log(flags.json ? JSON.stringify({ steps: [], reason: 'attachTo is none, or there is no tracker or git host connection' }) : 'Nothing to attach to (attachTo is none, or no connection).'); process.exit(0); }
  const done = readRecord(root, flags.id).some((r) => r.event === 'merged' && r.action === 'evidence');
  if (done && !flags.again && !flags['dry-run']) { console.log(flags.json ? JSON.stringify({ steps: [], already: true }) : 'The evidence was already sent for this delivery (--again sends it once more).'); process.exit(0); }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-attach-'));
  const fit = fitFiles(entries.map((e) => path.join(dir, e.file)), settings.maxUploadMB, tmpDir);
  const key = typeof flags.key === 'string' ? flags.key : '';
  const steps = plan({ config, settings, targets, key, pr: typeof flags.pr === 'string' ? flags.pr : '', files: fit.files, gh: ghVersion(), layers });
  const rel = (f) => (f.startsWith(tmpDir) ? `${path.basename(f)} (shrunk)` : path.relative(root, f).split(path.sep).join('/'));
  const shown = steps.map((s) => ({ ...s, files: (s.files || []).map(rel), ...(s.skipped ? { skipped: s.skipped.map(rel) } : {}) }));
  const result = { steps: shown, tooLarge: fit.left, shrunk: fit.shrunk, kept: evidenceKept(root, config), note };
  if (flags['dry-run']) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log(flags.json ? JSON.stringify(result, null, 2) : shown.map((s) => `${s.target}: ${s.method}${s.method === 'manual' || /mcp$/.test(s.method) ? ` (${s.reason})` : ''}; ${s.files.length} file(s)`).join('\n'));
    process.exit(0);
  }
  const tmpNote = path.join(tmpDir, 'note.md');
  fs.writeFileSync(tmpNote, note);
  let failed = false;
  for (const [i, s] of steps.entries()) {
    let r;
    if (s.method === 'gh') r = ghSend(s, tmpNote);
    else if (s.method === 'jira-rest') r = await jiraSend(s, note, withCredentials(process.env)).catch((e) => ({ ok: false, sent: [], error: e.message }));
    else if (s.method === 'bitbucket-rest') r = await bitbucketSend(s, note, { key, root }).catch((e) => ({ ok: false, sent: [], error: e.message }));
    else r = { ok: false, manual: true };
    shown[i].result = r.manual ? (/mcp$/.test(s.method) ? 'for the agent, through the Atlassian MCP server' : 'by hand') : r.ok ? 'sent' : `failed: ${r.error}`;
    if (!r.ok && !r.manual) failed = true;
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  if (steps.some((s, i) => shown[i].result === 'sent') && fs.existsSync(deliveryDir(root, flags.id))) addRecord(root, flags.id, { event: 'merged', action: 'evidence' });
  console.log(flags.json ? JSON.stringify(result, null, 2) : shown.map((s) => `${s.target}: ${s.result}${s.method === 'manual' || /mcp$/.test(s.method) ? ` (${s.reason})` : ''}`).join('\n'));
  process.exit(failed ? 1 : 0);
}
