import path from 'node:path';
import fs from 'node:fs';
// Nx Cloud refusing to write the remote cache in a run that passed: the run is green, so nobody reads its log, and
// every later run computes everything again (an organization over its plan's limits answered 401 on each write for
// days in a Nx + pnpm monorepo). After a read of the pipeline, the logs of the jobs or steps that passed are searched
// for Nx Cloud's refusals (a 401 or 403, read-only access, a plan, quota or billing limit) and one warning names what
// was found. Bounded: at most `maxLogs` logs, `budgetMs` in all, the last `maxBytes` of each; a log that cannot be read
// in time is left out, never a failure of the read.
import { spawnSync } from 'node:child_process';
import { tryGit } from '../../lib/run.mjs';
import { client as bitbucketClient, repoOf as bitbucketRepo } from '../bitbucket.mjs';

const NX_CLOUD = /nx[\s-]?cloud|cloud\.nx\.app|nx\.app\b/i;
const REFUSAL = /\b40[123]\b|unauthori[sz]ed|forbidden|read[- ]only|quota|plan limit|(exceed(ed|s)?|over|reached)\s+(the\s+|your\s+)?(free\s+|hobby\s+)?(plan|limit|quota)|payment required|upgrade (your|the) (plan|organi[sz]ation|subscription)|billing|(could not|unable to|failed to) (write|store|upload|save)|cache (was |is )?not (written|stored|uploaded|saved)/i;
// GitHub log lines start with a timestamp, and many tools color their output.
const clean = (l) => l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/^\S*\t?\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, '').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, '').trim();

// The lines of `text` where Nx Cloud refused a write: a refusal within three lines of a mention of Nx Cloud. At most
// `max` lines, each cut to 200 characters.
export function nxCloudRefusals(text, { max = 3 } = {}) {
  const lines = String(text || '').split(/\r?\n/).map(clean);
  const out = [];
  lines.forEach((l, i) => {
    if (out.length >= max || !l || !REFUSAL.test(l)) return;
    const near = lines.slice(Math.max(0, i - 3), i + 4).join('\n');
    if (!NX_CLOUD.test(near)) return;
    const cut = l.length > 200 ? `${l.slice(0, 197)}...` : l;
    if (!out.includes(cut)) out.push(cut);
  });
  return out;
}

// sources: [{ name, read: async (timeoutMs) => text }]. { found: [{ name, lines }], unread: n }.
export async function scanLogs(sources, { budgetMs = 30000, maxBytes = 4 * 1024 * 1024, maxLogs = 4, now = Date.now } = {}) {
  const end = now() + budgetMs;
  const found = []; let unread = 0;
  for (const s of sources.slice(0, maxLogs)) {
    const left = end - now();
    if (left < 2000) { unread++; continue; }
    let text = '';
    // A reader that ignores the time it is given (the Bitbucket client keeps its own 30 s) is cut at it anyway.
    const each = Math.min(left, 20000);
    let timer;
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('late')), each); });
    try { text = String(await Promise.race([s.read(each), late]) ?? ''); } catch { unread++; continue; } finally { clearTimeout(timer); }
    const lines = nxCloudRefusals(text.length > maxBytes ? text.slice(-maxBytes) : text);
    if (lines.length) found.push({ name: s.name, lines });
  }
  unread += Math.max(0, sources.length - maxLogs);
  return { found, unread };
}

// The job id of a GitHub check run that passed, from its details URL (…/actions/runs/<run>/job/<job>).
const jobOf = (i) => (String(i.url || '').match(/\/actions\/runs\/\d+\/job\/(\d+)/) || [])[1] || '';

function ghLog(root, repo, job) {
  return async (timeout) => {
    const r = spawnSync('gh', ['run', 'view', '--job', job, '--log', '-R', repo], { cwd: root, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 });
    if (r.error || r.status !== 0) throw new Error('log not read');
    return r.stdout;
  };
}

// The warning for prPipeline's result: { nxCloudWrite: { warning, found } } or {}. Reads logs only of a run that ended
// (passed or failed: a pending one's log is not whole) and of the jobs or steps that passed (the failing ones' logs are
// read by the session anyway). `readLog(item)` replaces the host's reader (tests); with a gh or bb client passed in
// and no readLog, GitHub logs are not read (no real gh in a test).
export async function nxCloudWrite(root, { host, state, items = [], pipeline = null, gh = null, bb = null, readLog = null, ...limits } = {}) {
  if (!['passed', 'failed'].includes(state)) return {};
  let sources = [];
  const passed = items.filter((i) => i.state === 'passed');
  if (readLog) sources = passed.map((i) => ({ name: i.name, read: () => readLog(i) }));
  // Only an Nx workspace can have Nx Cloud refuse a write; anywhere else no log is downloaded for it.
  else if (!fs.existsSync(path.join(root, 'nx.json'))) return {};
  else if (host === 'github' && !gh) {
    const repo = (String(tryGit(['remote', 'get-url', 'origin'], root) || '').match(/github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/) || [])[1];
    if (repo) sources = passed.map((i) => ({ name: i.name, job: jobOf(i) })).filter((s) => s.job).map((s) => ({ name: s.name, read: ghLog(root, repo, s.job) }));
  } else if (host === 'bitbucket' && pipeline?.uuid) {
    const c = bb || (() => { const where = bitbucketRepo(root); return where && bitbucketClient(where); })();
    if (c) {
      let steps = [];
      try { steps = await c.steps(pipeline.uuid); } catch {}
      sources = steps.filter((s) => s.state === 'COMPLETED' && s.result === 'SUCCESSFUL' && s.uuid).map((s) => ({ name: s.name, read: () => c.log(pipeline.uuid, s.uuid) }));
    }
  }
  if (!sources.length) return {};
  const { found, unread } = await scanLogs(sources, limits);
  if (!found.length) return {};
  const where = found.map((f) => f.name).join(', ');
  return { nxCloudWrite: { found, ...(unread ? { unread } : {}), warning: `Nx Cloud refused to write the remote cache in ${where}, which passed: "${found[0].lines[0]}". Later runs compute everything again; check the Nx Cloud organization's plan and the token's write access (or turn Nx Cloud off and cache locally), and tell the person once.` } };
}

// The report's line for it, or none.
export const nxCloudWriteLines = (r) => (r?.nxCloudWrite?.warning ? [`- warning: ${r.nxCloudWrite.warning}`] : []);
