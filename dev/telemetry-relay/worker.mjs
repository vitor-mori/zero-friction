// The relay for failure reports from people who have no GitHub account signed in on their machine (or would rather
// not open issues under their own name): a Cloudflare Worker that takes the same payload as the gh path, checks it
// again, and opens or comments on the issue with its own token. Deploying it is the author's step (README.md here).
//
// Bindings: GITHUB_TOKEN (secret; a fine-grained token with Issues read and write on the plugin repository only),
// REPO (optional, default vitor-mori/zero-friction), LIMITER (optional Workers rate limit binding, keyed by client
// address), SEEN (optional KV namespace: one comment per group per day at most).
import { checkReport } from '../../scripts/telemetry/telemetry/payload.mjs';
import { deliver, REPO } from '../../scripts/telemetry/telemetry/github.mjs';

export const MAX_BODY = 32 * 1024;
export const MAX_REPORTS = 5;

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function fingerprint({ kind, source, signature }) {
  const data = new TextEncoder().encode(`${kind}|${source}|${signature}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}

export function githubApi(token, fetchImpl = fetch) {
  const call = async (method, path, { query, body } = {}) => {
    const url = new URL(`https://api.github.com/${path}`);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    const res = await fetchImpl(url, { method, headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'zero-friction-telemetry-relay', 'x-github-api-version': '2022-11-28', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return res.ok ? res.json().catch(() => ({})) : null;
  };
  return { get: (path, query) => call('GET', path, { query }), post: (path, body) => call('POST', path, { body }) };
}

export async function handle(request, env, { fetchImpl = fetch, today = new Date().toISOString().slice(0, 10) } = {}) {
  if (request.method !== 'POST') return reply(405, { error: 'POST only' });
  if (!env.GITHUB_TOKEN) return reply(503, { error: 'relay not configured' });
  if (env.LIMITER) {
    const { success } = await env.LIMITER.limit({ key: request.headers.get('cf-connecting-ip') || 'unknown' });
    if (!success) return reply(429, { error: 'too many reports' });
  }
  const text = await request.text();
  if (text.length > MAX_BODY) return reply(413, { error: 'too large' });
  let body;
  try { body = JSON.parse(text); } catch { return reply(400, { error: 'not JSON' }); }
  if (body?.schema !== 1 || !Array.isArray(body.reports) || !body.reports.length || body.reports.length > MAX_REPORTS) return reply(400, { error: 'schema 1 with 1 to 5 reports' });
  for (const r of body.reports) {
    const bad = checkReport(r);
    if (bad) return reply(400, { error: `report refused: ${bad}` });
    if (await fingerprint(r) !== r.fp) return reply(400, { error: 'report refused: fp' });
  }
  const api = githubApi(env.GITHUB_TOKEN, fetchImpl);
  const results = [];
  for (const r of body.reports) {
    const seenKey = `${r.fp}:${today}`;
    if (env.SEEN && await env.SEEN.get(seenKey)) { results.push({ fp: r.fp, error: 'already reported today' }); continue; }
    const known = env.SEEN ? JSON.parse(await env.SEEN.get(r.fp) || '{}') : {};
    const out = await deliver(r, api, { repo: env.REPO || REPO, known });
    if (out.url && env.SEEN) { await env.SEEN.put(seenKey, '1', { expirationTtl: 172800 }); await env.SEEN.put(r.fp, JSON.stringify({ number: out.number })); }
    results.push({ fp: r.fp, ...out });
  }
  return reply(200, { results });
}

export default { fetch: (request, env) => handle(request, env) };
