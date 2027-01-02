#!/usr/bin/env node
// Bitbucket Cloud over REST 2.0, for deliveries whose git host is Bitbucket and whose connection is the REST API,
// or when the Atlassian MCP server does not list Bitbucket tools (they need its v2 endpoint and a workspace linked
// to an Atlassian organization). Endpoints and scopes checked against Bitbucket's OpenAPI description
// (api.bitbucket.org/swagger.json) on 2026-12-23.
// Auth: Basic with the account email (plugin option api_user -> ZF_API_USER) and an Atlassian API token with
// Bitbucket scopes (option git_host_token -> ZF_GIT_HOST_TOKEN). Never prints them.
//   bitbucket.mjs repo                                     workspace and repo slug read from the origin remote
//   bitbucket.mjs pr-find --source <branch>                open PR of a branch (id, url, state)
//   bitbucket.mjs pr-create --source <b> --dest <b> --title <t> [--description-file f] [--close-source]
//   bitbucket.mjs pr-get <id>
//   bitbucket.mjs comments <id>                            comments, inline ones with file and line
//   bitbucket.mjs comment <id> --body-file <file>          adds a comment (markdown)
//   bitbucket.mjs pipelines --branch <b> [--limit n]       newest first
//   bitbucket.mjs steps <pipeline uuid>
//   (statuses <commit>: the build statuses other services report on a commit; read by pr-pipeline.mjs)
//   bitbucket.mjs baseline --branch <b> [--limit 10]   median and p90 seconds per step over the last finished runs
//   bitbucket.mjs log <pipeline uuid> <step uuid>          the step's log (last 200 lines)
//   bitbucket.mjs rerun --branch <b>                       starts a new pipeline on the branch (new uuid)
//   bitbucket.mjs tail <file> [--lines 200]              last lines of a step log saved to a file (the Atlassian MCP saves
//                                                          a long getBitbucketRepoPipelineStepLog answer): JSON taken
//                                                          apart, colour codes and carriage returns out; no credentials
//   bitbucket.mjs stop <pipeline uuid>                     stops a pipeline that has not finished (POST .../stopPipeline,
//                                                          204; 400 when it already finished; scope write:pipeline:bitbucket,
//                                                          checked in api.bitbucket.org/swagger.json on 2026-12-31)
//   bitbucket.mjs merge <id> [--strategy squash|merge_commit|fast_forward] [--message-file f] [--close-source]
// Opening, commenting, rerunning and merging are visible to other people: run them only after the person's yes.
// Stopping a pipeline that a newer push of the same branch made useless needs none (pr-pipeline.mjs does it).
// Options: --workspace <w> --repo <slug> (instead of the remote), --json.
// Exit 0 ok; 1 Bitbucket refused (status and message printed) or did not answer within 30 seconds; 2 usage, no
// credentials or no Bitbucket remote.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import { parseArgs, isMain } from '../lib/args.mjs';
import { withCredentials } from '../lib/plugin-options.mjs';

export const API = 'https://api.bitbucket.org/2.0';
// How long one REST call may take before it counts as not read (a timeout error, `timeout: true`).
export const TIMEOUT_MS = 30000;
// Scopes of an Atlassian API token for Bitbucket that these commands use (from the OpenAPI security entries).
export const SCOPES = {
  read: ['read:repository:bitbucket', 'read:pullrequest:bitbucket', 'read:pipeline:bitbucket'],
  write: ['write:pullrequest:bitbucket'],
  rerun: ['write:pipeline:bitbucket'],
  // Stopping a pipeline a newer push made useless (pr-pipeline.mjs): the same scope as a rerun.
  stop: ['write:pipeline:bitbucket'],
};

// How a pipeline started: 'push' (a push to the branch, the PR pipeline of a push included), 'manual' (someone ran
// it), 'schedule', or '' when Bitbucket does not say. Its trigger is { type: "pipeline_trigger_push" } or
// "pipeline_trigger_manual" (OpenAPI definitions), often with name PUSH or MANUAL.
export function triggerOf(p) {
  const t = `${p?.trigger?.type || ''} ${p?.trigger?.name || ''}`.toLowerCase();
  return /push/.test(t) ? 'push' : /manual/.test(t) ? 'manual' : /schedul/.test(t) ? 'schedule' : '';
}

// git@bitbucket.org:ws/repo.git, https://user@bitbucket.org/ws/repo(.git) -> { workspace, repo }
export function parseRemote(url) {
  const m = String(url || '').trim().match(/bitbucket\.org[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/);
  return m ? { workspace: m[1], repo: m[2] } : null;
}
export function repoOf(cwd = process.cwd(), flags = {}) {
  if (flags.workspace && flags.repo) return { workspace: flags.workspace, repo: flags.repo };
  const r = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf8' });
  return parseRemote(r.stdout);
}

// A value inside a double-quoted string of Bitbucket's query language: backslashes and quotes escaped, so a branch
// name cannot end the string and add conditions of its own.
export const bbqString = (v) => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

// The credentials come from `env`, else from the plugin's options file (lib/plugin-options.mjs withCredentials).
export function client({ workspace, repo }, env = withCredentials(process.env), fetchImpl = fetch) {
  if (!env.ZF_API_USER || !env.ZF_GIT_HOST_TOKEN) return null;
  const auth = `Basic ${Buffer.from(`${env.ZF_API_USER}:${env.ZF_GIT_HOST_TOKEN}`).toString('base64')}`;
  const base = `${API}/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repo)}`;
  const call = async (method, p, body, { text = false } = {}) => {
    // A Bitbucket that never answers would hold the caller (pr-pipeline.mjs, a session polling) until its own limit.
    let r; let raw;
    try {
      r = await fetchImpl(`${base}${p}`, { method, headers: { Authorization: auth, Accept: text ? 'text/plain' : 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(TIMEOUT_MS) });
      raw = await r.text();
    } catch (e) {
      if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw Object.assign(new Error(`Bitbucket did not answer within ${TIMEOUT_MS / 1000} seconds (${method} ${p.split('?')[0]}); read again later`), { timeout: true });
      throw e;
    }
    let data = raw;
    if (!text) { try { data = raw ? JSON.parse(raw) : {}; } catch { /* keep text */ } }
    if (!r.ok) throw Object.assign(new Error(`Bitbucket answered HTTP ${r.status}${data?.error?.message ? `: ${data.error.message}` : ''}`), { status: r.status });
    return data;
  };
  const pr = (x) => ({ id: x.id, title: x.title, state: x.state, url: x.links?.html?.href || '', source: x.source?.branch?.name, sourceRepo: x.source?.repository?.full_name || '', destination: x.destination?.branch?.name });
  return {
    async findPr(source) {
      const q = encodeURIComponent(`source.branch.name="${bbqString(source)}" AND state="OPEN"`);
      const d = await call('GET', `/pullrequests?q=${q}`);
      return (d.values || []).map(pr);
    },
    async createPr({ source, dest, title, description = '', closeSource = false }) {
      return pr(await call('POST', '/pullrequests', { title, description, source: { branch: { name: source } }, destination: { branch: { name: dest } }, close_source_branch: closeSource }));
    },
    async getPr(id) { return pr(await call('GET', `/pullrequests/${id}`)); },
    async comments(id) {
      const out = [];
      let next = `/pullrequests/${id}/comments?pagelen=100`;
      while (next) {
        const d = await call('GET', next);
        for (const c of d.values || []) if (!c.deleted) out.push({ id: c.id, author: c.user?.display_name || '', text: c.content?.raw || '', file: c.inline?.path || '', line: c.inline?.to ?? c.inline?.from ?? null, parent: c.parent?.id || null, updated: c.updated_on || c.created_on || '' });
        next = d.next ? d.next.replace(base, '') : '';
      }
      return out;
    },
    async comment(id, raw) { const c = await call('POST', `/pullrequests/${id}/comments`, { content: { raw } }); return { id: c.id, url: c.links?.html?.href || '' }; },
    async pipelines(branch, limit = 5) {
      const d = await call('GET', `/pipelines?target.branch=${encodeURIComponent(branch)}&sort=-created_on&pagelen=${limit}`);
      return (d.values || []).map((p) => ({ uuid: p.uuid, number: p.build_number, state: p.state?.name, result: p.state?.result?.name || '', commit: p.target?.commit?.hash || '', created: p.created_on, trigger: triggerOf(p), selector: p.target?.selector?.type || '' }));
    },
    async steps(pipeline) {
      const d = await call('GET', `/pipelines/${encodeURIComponent(pipeline)}/steps`);
      return (d.values || []).map((s) => ({ uuid: s.uuid, name: s.name, state: s.state?.name, result: s.state?.result?.name || '', seconds: s.duration_in_seconds ?? null }));
    },
    // The baseline tuning-pipelines starts from: for the last `limit` finished pipelines of a branch, each step's
    // median and p90 duration in seconds, with how many runs had it. [{ step, runs, median, p90 }].
    async baseline(branch, limit = 10) {
      const runs = (await this.pipelines(branch, limit)).filter((p) => p.state === 'COMPLETED');
      const by = new Map();
      for (const p of runs) for (const s of await this.steps(p.uuid)) {
        if (s.seconds == null) continue;
        if (!by.has(s.name)) by.set(s.name, []);
        by.get(s.name).push(s.seconds);
      }
      const at = (xs, q) => { const v = [...xs].sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.ceil(q * v.length) - 1)]; };
      return [...by].map(([step, xs]) => ({ step, runs: xs.length, median: at(xs, 0.5), p90: at(xs, 0.9) }));
    },
    // Build statuses other services report on a commit (Nx Cloud, a scanner), beside Bitbucket's own pipelines.
    async statuses(commit) {
      const d = await call('GET', `/commit/${encodeURIComponent(commit)}/statuses?pagelen=100`);
      return (d.values || []).map((x) => ({ key: x.key || '', name: x.name || x.key || '', state: x.state || '', url: x.url || '', updated: x.updated_on || '' }));
    },
    async log(pipeline, step) { return call('GET', `/pipelines/${encodeURIComponent(pipeline)}/steps/${encodeURIComponent(step)}/log`, null, { text: true }); },
    // 204 when Bitbucket took the stop; a pipeline that finished meanwhile answers 400, which is no error here.
    async stop(pipeline) {
      try { await call('POST', `/pipelines/${encodeURIComponent(pipeline)}/stopPipeline`); return { stopped: true }; } catch (e) { if (e.status === 400) return { stopped: false, finished: true }; throw e; }
    },
    async rerun(branch) { const p = await call('POST', '/pipelines', { target: { type: 'pipeline_ref_target', ref_type: 'branch', ref_name: branch } }); return { uuid: p.uuid, number: p.build_number }; },
    async merge(id, { strategy = 'squash', message = '', closeSource = false } = {}) {
      const d = await call('POST', `/pullrequests/${id}/merge`, { type: 'pullrequest_merge_parameters', merge_strategy: strategy, close_source_branch: closeSource, ...(message ? { message } : {}) });
      return pr(d);
    },
  };
}

// The last `n` lines of a step log as text: a saved MCP answer is JSON whose strings hold the log (with \n and \r
// escaped), a REST answer is the text itself. Progress lines that \r overwrote become lines of their own.
export function logTail(raw, n = 200) {
  let text = String(raw || '');
  try {
    const strings = [];
    const walk = (v) => { if (typeof v === 'string') strings.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
    walk(JSON.parse(text));
    if (strings.length) text = strings.sort((a, b) => b.length - a.length)[0];
  } catch { /* plain text */ }
  const lines = stripVTControlCharacters(text).replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, ''));
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.slice(-n).join('\n');
}

export const STRATEGIES = ['merge_commit', 'squash', 'fast_forward', 'squash_fast_forward', 'rebase_fast_forward', 'rebase_merge'];

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'close-source']);
  const [cmd, a1, a2] = _;
  const where = repoOf(process.cwd(), flags);
  const say = (v, text) => console.log(flags.json ? JSON.stringify(v, null, 2) : text);
  const usage = () => { console.error('Usage: bitbucket.mjs repo | pr-find --source b | pr-create --source b --dest b --title t [--description-file f] | pr-get id | comments id | comment id --body-file f | pipelines --branch b | steps uuid | baseline --branch b [--limit n] | log pipeline step | rerun --branch b | stop pipeline | tail file [--lines n] | merge id [--strategy s] [--message-file f] [--close-source]  [--workspace w --repo r] [--json]'); process.exit(2); };
  if (!cmd) usage();
  if (cmd === 'tail') { if (!a1) usage(); console.log(logTail(fs.readFileSync(a1, 'utf8'), Number(flags.lines) || 200)); process.exit(0); }
  if (!where) { console.error('No Bitbucket remote: origin is not on bitbucket.org. Pass --workspace and --repo.'); process.exit(2); }
  if (cmd === 'repo') { say(where, `${where.workspace}/${where.repo}`); process.exit(0); }
  const bb = client(where);
  if (!bb) { console.error(`No credentials: set the git host token (an Atlassian API token with ${[...SCOPES.read, ...SCOPES.write].join(', ')}) and the account email in /plugin configure; they reach scripts from the next session start.`); process.exit(2); }
  const read = (f) => (f ? fs.readFileSync(f, 'utf8') : '');
  try {
    if (cmd === 'pr-find') { if (!flags.source) usage(); const r = await bb.findPr(flags.source); say(r, r.map((p) => `#${p.id} ${p.state} ${p.url}`).join('\n') || 'No open PR for this branch.'); }
    else if (cmd === 'pr-create') { if (!flags.source || !flags.dest || !flags.title) usage(); const r = await bb.createPr({ source: flags.source, dest: flags.dest, title: flags.title, description: read(flags['description-file']), closeSource: !!flags['close-source'] }); say(r, `#${r.id} ${r.url}`); }
    else if (cmd === 'pr-get') { if (!a1) usage(); const r = await bb.getPr(a1); say(r, `#${r.id} ${r.state} ${r.source} -> ${r.destination} ${r.url}`); }
    else if (cmd === 'comments') { if (!a1) usage(); const r = await bb.comments(a1); say(r, r.map((c) => `${c.id}${c.parent ? ` (reply to ${c.parent})` : ''} ${c.author}${c.file ? ` ${c.file}:${c.line ?? ''}` : ''}: ${c.text.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n') || 'No comments.'); }
    else if (cmd === 'comment') { if (!a1 || !flags['body-file']) usage(); const r = await bb.comment(a1, read(flags['body-file'])); say(r, r.url || `comment ${r.id}`); }
    else if (cmd === 'pipelines') { if (!flags.branch) usage(); const r = await bb.pipelines(flags.branch, Number(flags.limit) || 5); say(r, r.map((p) => `${p.number} ${p.state}${p.result ? `/${p.result}` : ''} ${p.commit.slice(0, 8)} ${p.uuid}`).join('\n') || 'No pipelines for this branch.'); }
    else if (cmd === 'steps') { if (!a1) usage(); const r = await bb.steps(a1); say(r, r.map((s) => `${s.name}: ${s.state}${s.result ? `/${s.result}` : ''}${s.seconds != null ? ` ${s.seconds}s` : ''} ${s.uuid}`).join('\n')); }
    else if (cmd === 'baseline') { if (!flags.branch) usage(); const r = await bb.baseline(flags.branch, Number(flags.limit) || 10); say(r, r.map((s) => `${s.step}: median ${s.median}s, p90 ${s.p90}s (${s.runs} runs)`).join('\n') || 'No finished pipelines with step times for this branch.'); }
    else if (cmd === 'log') { if (!a1 || !a2) usage(); const t = String(await bb.log(a1, a2)); console.log(t.split('\n').slice(-200).join('\n')); }
    else if (cmd === 'stop') { if (!a1) usage(); const r = await bb.stop(a1); say(r, r.stopped ? `stopped ${a1}` : `${a1} had already finished`); }
    else if (cmd === 'rerun') { if (!flags.branch) usage(); const r = await bb.rerun(flags.branch); say(r, `pipeline ${r.number} ${r.uuid}`); }
    else if (cmd === 'merge') {
      if (!a1) usage();
      const strategy = flags.strategy || 'squash';
      if (!STRATEGIES.includes(strategy)) { console.error(`--strategy is one of ${STRATEGIES.join(', ')}`); process.exit(2); }
      const r = await bb.merge(a1, { strategy, message: read(flags['message-file']), closeSource: !!flags['close-source'] }); say(r, `#${r.id} ${r.state}`);
    } else usage();
  } catch (e) { console.error(e.message); process.exit(1); }
}
