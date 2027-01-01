// The two ways a summary leaves the machine:
// - gh: the person's signed-in GitHub CLI opens or comments on an issue in the plugin's repository, under their
//   own account. Works for anyone who can open issues there (the author now; anyone once the repository is public).
// - relay: a POST to an endpoint that holds its own token and opens the issue for them, with no account of theirs
//   (dev/telemetry-relay/). Used only when an endpoint is set.
import { spawnSync } from 'node:child_process';
import { spawnCmd } from '../../lib/run.mjs';
import { deliver, REPO } from './github.mjs';

export { REPO };

function gh(args, env = process.env) {
  const bin = env.ZF_GH || 'gh';
  const opts = { encoding: 'utf8', env, timeout: 30000 };
  const r = /\.(mjs|js)$/.test(bin) ? spawnSync(process.execPath, [bin, ...args], opts) : spawnCmd(bin, args, opts);
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || r.error?.message || '').trim() };
}
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };

export function ghTransport({ repo = REPO, env = process.env } = {}) {
  const api = {
    get: async (p, query = {}) => json(gh(['api', '-X', 'GET', p, ...Object.entries(query).flatMap(([k, v]) => ['-f', `${k}=${v}`])], env).out),
    post: async (p, body = {}) => { const r = gh(['api', p, ...Object.entries(body).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => ['-f', `${k}[]=${x}`]).flat() : ['-f', `${k}=${v}`]))], env); return r.ok ? json(r.out) || {} : null; },
  };
  return {
    name: 'gh',
    available() {
      // One read of the repository tells both: gh runs, is signed in, and reaches it. `gh auth status` alone can
      // report a working token as invalid (seen in a cloud session where gh api worked).
      const r = gh(['api', `repos/${repo}`, '--jq', '.has_issues'], env);
      if (!r.ok) return { ok: false, why: /not found|404/i.test(r.err) ? `gh cannot reach ${repo}` : 'gh is missing, not signed in, or cannot reach the repository' };
      return r.out === 'false' ? { ok: false, why: `${repo} has issues turned off` } : { ok: true };
    },
    send: (p, known = {}) => deliver(p, api, { repo, known }),
  };
}

export function relayTransport({ endpoint, version, fetchImpl = globalThis.fetch } = {}) {
  return {
    name: 'relay',
    available() { return /^https:\/\//.test(endpoint || '') && fetchImpl ? { ok: true } : { ok: false, why: 'no https endpoint set' }; },
    async sendAll(payloads) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      try {
        const res = await fetchImpl(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ schema: 1, plugin: version, reports: payloads }), signal: ctl.signal });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) return payloads.map(() => ({ error: body.error || `HTTP ${res.status}` }));
        return payloads.map((p) => (body.results || []).find((r) => r.fp === p.fp) || { error: 'not in the answer' });
      } catch (e) { return payloads.map(() => ({ error: e.name === 'AbortError' ? 'timed out' : e.message })); }
      finally { clearTimeout(timer); }
    },
  };
}

// Which one to use: via gh or relay as set, or auto (the relay when an endpoint is set, else gh).
export function pickTransport(c, { version, env = process.env, fetchImpl } = {}) {
  if (c.via === 'local') return { transport: null, why: 'telemetry.via is local: kept on this machine' };
  const order = c.via === 'gh' ? ['gh'] : c.via === 'relay' ? ['relay'] : c.endpoint ? ['relay', 'gh'] : ['gh'];
  const why = [];
  for (const name of order) {
    const t = name === 'gh' ? ghTransport({ env }) : relayTransport({ endpoint: c.endpoint, version, fetchImpl });
    const a = t.available();
    if (a.ok) return { transport: t };
    why.push(a.why);
  }
  return { transport: null, why: why.join('; ') };
}
