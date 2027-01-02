// The relay for failure reports from people who have no GitHub account signed in on their machine (or would rather
// not open issues under their own name): a Cloudflare Worker that takes the same payload as the gh path, checks it
// again, and opens or comments on the issue with its own token. Deploying it is the author's step (README.md here).
//
// Bindings: GITHUB_TOKEN (secret; a fine-grained token with Issues read and write on the plugin repository only),
// SEEN (KV namespace, required: one report per group per day, the issue of each group, a daily cap on new issues
// and comments for the whole relay, and a daily cap of posts per client address, kept as a hash of the address),
// REPO (optional, default vitor-mori/zero-friction), LIMITER (optional Workers rate limit binding for bursts, keyed
// by client address). Without GITHUB_TOKEN or SEEN the relay answers 503 to everything. vocab.json (build.mjs) holds
// the plugin's files and words over its last releases and the version it was built from: a report must name one of
// those files and keep only those words, and its signature must be one the sender's scrub leaves as it is and
// looksClean accepts (no @, # before a digit, | or quote). A report a newer plugin sent that fails on a file or a word
// is answered "relay older than <version>", so the sender knows it is the relay that lags.
import { checkReport } from '../../scripts/telemetry/telemetry/payload.mjs';
import { deliver, REPO } from '../../scripts/telemetry/telemetry/github.mjs';

export const MAX_BODY = 32 * 1024;
export const MAX_REPORTS = 5;
// For the whole relay, per day: what a flood of made-up reports can cost at most.
export const DAILY_CAP = { issue: 10, comment: 50 };
// Per client address, per day: a machine sends at most once a day, so this leaves room for a few machines behind one
// address and none for a flood from one.
export const ADDRESS_DAILY_CAP = 20;
// Approximate: see under() below.

// The refusals that come from the vocabulary: a file or a word the relay's build does not know.
const VOCAB_REASONS = new Set(['source', 'frames', 'signature']);
const VERSION = /^\d{1,4}(?:\.\d{1,4}){0,2}(?:-[\w.]{1,20})?$/;
export function compareVersions(a, b) {
  const pa = String(a).split('-')[0].split('.').map(Number); const pb = String(b).split('-')[0].split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}
// The sender's plugin version, when it is a version (the post's own, else the newest its report names).
function senderVersion(body, r) {
  const own = typeof body?.plugin === 'string' && VERSION.test(body.plugin) ? body.plugin : '';
  const named = Array.isArray(r?.versions) ? r.versions.filter((v) => typeof v === 'string' && VERSION.test(v)).sort(compareVersions).at(-1) : '';
  return own || named || '';
}
// Why a report is refused, in words the sender can act on: a report from a newer plugin than the relay's build is
// refused because the relay lags (the maintainer deploys again), not because the report is wrong.
export function refusal(bad, { body, report, vocab }) {
  const from = senderVersion(body, report);
  if (VOCAB_REASONS.has(bad) && vocab?.version && from && compareVersions(from, vocab.version) > 0) return `report refused: relay older than ${from} (built from ${vocab.version}): ${bad}`;
  return `report refused: ${bad}`;
}

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function sha(text, n = 12) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, n);
}
const fingerprint = ({ kind, source, signature }) => sha(`${kind}|${source}|${signature}`);

export function githubApi(token, fetchImpl = fetch) {
  const call = async (method, path, { query, body } = {}) => {
    const url = new URL(`https://api.github.com/${path}`);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    const res = await fetchImpl(url, { method, headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'zero-friction-telemetry-relay', 'x-github-api-version': '2022-11-28', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return res.ok ? res.json().catch(() => ({})) : null;
  };
  const safe = (fn) => async (...a) => { try { return await fn(...a); } catch { return null; } };
  return { get: safe((path, query) => call('GET', path, { query })), post: safe((path, body) => call('POST', path, { body })) };
}

// The cap is counted in KV, which is eventually consistent: requests at the same moment can pass it by a few. It is
// charged only for what reached GitHub.
const under = async (env, key, cap) => Number(await env.SEEN.get(key) || 0) < cap;
async function bump(env, key) {
  await env.SEEN.put(key, String(Number(await env.SEEN.get(key) || 0) + 1), { expirationTtl: 172800 });
}

export async function handle(request, env, { fetchImpl = fetch, today = new Date().toISOString().slice(0, 10), vocab } = {}) {
  if (request.method !== 'POST') return reply(405, { error: 'POST only' });
  if (!env.GITHUB_TOKEN || !env.SEEN || !vocab) return reply(503, { error: 'relay not configured' });
  if (!/^application\/json\s*(?:;|$)/i.test(request.headers.get('content-type') || '')) return reply(415, { error: 'content-type must be application/json' });
  const address = request.headers.get('cf-connecting-ip');
  if (!address) return reply(400, { error: 'no client address' });
  if (env.LIMITER) {
    const { success } = await env.LIMITER.limit({ key: address });
    if (!success) return reply(429, { error: 'too many reports' });
  }
  // Only a hash of the address is kept, for two days, to count its posts.
  const addressKey = `addr:${await sha(`${env.REPO || REPO}|${address}`, 16)}:${today}`;
  if (!await under(env, addressKey, ADDRESS_DAILY_CAP)) return reply(429, { error: 'daily limit for this address reached' });
  await bump(env, addressKey);
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return reply(413, { error: 'too large' });
  const text = await request.text();
  if (text.length > MAX_BODY) return reply(413, { error: 'too large' });
  let body;
  try { body = JSON.parse(text); } catch { return reply(400, { error: 'not JSON' }); }
  if (body?.schema !== 1 || !Array.isArray(body.reports) || !body.reports.length || body.reports.length > MAX_REPORTS) return reply(400, { error: 'schema 1 with 1 to 5 reports' });
  const api = githubApi(env.GITHUB_TOKEN, fetchImpl);
  const results = [];
  // Each report is judged alone: one that names a file of another release than the relay's is refused, the rest go.
  for (const r of body.reports) {
    const bad = checkReport(r, { vocab }) || (await fingerprint(r) !== r.fp ? 'fp' : null);
    if (bad) { results.push({ fp: typeof r?.fp === 'string' ? r.fp.slice(0, 12) : '', error: refusal(bad, { body, report: r, vocab }) }); continue; }
    let known = {};
    try { known = JSON.parse(await env.SEEN.get(r.fp) || '{}') || {}; } catch {}
    // A group closed as not planned is not reported again.
    if (known.stopped) { results.push({ fp: r.fp, action: 'stopped', number: known.number, url: known.url }); continue; }
    // A group already reported today gets its issue back as a success, so the sender records it and moves on.
    if (await env.SEEN.get(`${r.fp}:${today}`)) { results.push(known.url ? { fp: r.fp, action: 'known', number: known.number, url: known.url } : { fp: r.fp, error: 'already reported today' }); continue; }
    const capKey = `cap:${known.number ? 'comment' : 'issue'}:${today}`;
    if (!await under(env, capKey, known.number ? DAILY_CAP.comment : DAILY_CAP.issue)) { results.push({ fp: r.fp, error: 'daily cap reached' }); continue; }
    const out = await deliver(r, api, { repo: env.REPO || REPO, known });
    if (out.url) {
      if (out.action !== 'stopped') await bump(env, capKey);
      await env.SEEN.put(`${r.fp}:${today}`, '1', { expirationTtl: 172800 });
      await env.SEEN.put(r.fp, JSON.stringify({ number: out.number, url: out.url, ...(out.action === 'stopped' ? { stopped: true } : {}) }));
    }
    results.push({ fp: r.fp, ...out });
  }
  return reply(200, { results });
}
