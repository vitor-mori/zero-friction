// The two ways a summary leaves the machine:
// - gh: the person's signed-in GitHub CLI opens or comments on an issue in the plugin's repository, under their
//   own account. Works for anyone who can open issues there (the author now; anyone once the repository is public).
//   Always on github.com: GH_HOST and the enterprise variables are taken out of gh's environment, and --hostname
//   is passed. Which account gh posts as (GH_TOKEN, GITHUB_TOKEN or its own sign-in) is read with `gh api user`,
//   shown by status and preview, kept at the first send, and a later send under another account is refused until the
//   person accepts it (telemetry.mjs accept-login).
// - relay: a POST to an endpoint that holds its own token and opens the issue for them, with no account of theirs
//   (dev/telemetry-relay/). Used only when an https endpoint is set.
import { spawnSync } from 'node:child_process';
import { spawnCmd } from '../../lib/run.mjs';
import { deliver, REPO } from './github.mjs';
import { testMode } from './store.mjs';

export { REPO };
export const HOST = 'github.com';
const DROP = ['GH_HOST', 'GH_ENTERPRISE_TOKEN', 'GH_ENTERPRISE_HOST', 'GITHUB_ENTERPRISE_TOKEN', 'GH_REPO'];

// gh's environment: the caller's, without what points it at another host. ZF_GH (a fake gh) only in the tests.
export function ghEnv(env = process.env) {
  const out = { ...env };
  for (const k of DROP) delete out[k];
  return out;
}

function gh(args, env = process.env) {
  const bin = testMode(env) && env.ZF_GH ? env.ZF_GH : 'gh';
  const opts = { encoding: 'utf8', env: ghEnv(env), timeout: 30000 };
  const all = [...args, '--hostname', HOST];
  const r = /\.(mjs|js)$/.test(bin) ? spawnSync(process.execPath, [bin, ...all], opts) : spawnCmd(bin, all, opts);
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || r.error?.message || '').trim() };
}
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };

// The GitHub login gh posts as, or null when it cannot tell.
export function ghLogin(env = process.env) {
  const r = gh(['api', 'user', '--jq', '.login'], env);
  return r.ok && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/.test(r.out) ? r.out : null;
}

export function ghTransport({ repo = REPO, env = process.env } = {}) {
  const api = {
    get: async (p, query = {}) => json(gh(['api', '-X', 'GET', p, ...Object.entries(query).flatMap(([k, v]) => ['-f', `${k}=${v}`])], env).out),
    post: async (p, body = {}) => { const r = gh(['api', p, ...Object.entries(body).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => ['-f', `${k}[]=${x}`]).flat() : ['-f', `${k}=${v}`]))], env); return r.ok ? json(r.out) || {} : null; },
  };
  let login;
  return {
    name: 'gh',
    available() {
      // One read of the repository tells both: gh runs, is signed in, and reaches it. `gh auth status` alone can
      // report a working token as invalid (seen in a cloud session where gh api worked).
      const r = gh(['api', `repos/${repo}`, '--jq', '.has_issues'], env);
      if (!r.ok) return { ok: false, why: /not found|404/i.test(r.err) ? `gh cannot reach ${repo}` : 'gh is missing, not signed in, or cannot reach the repository' };
      if (r.out === 'false') return { ok: false, why: `${repo} has issues turned off` };
      login = ghLogin(env);
      return login ? { ok: true, login } : { ok: false, why: 'gh cannot tell which GitHub account it posts as (gh api user failed)' };
    },
    get login() { return login; },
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
        const res = await fetchImpl(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ schema: 1, plugin: version, reports: payloads }), signal: ctl.signal, redirect: 'error' });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) return payloads.map(() => ({ error: String(body.error || `HTTP ${res.status}`).slice(0, 200) }));
        return payloads.map((p) => (body.results || []).find((r) => r.fp === p.fp) || { error: 'not in the answer' });
      } catch (e) { return payloads.map(() => ({ error: e.name === 'AbortError' ? 'timed out' : String(e.message).slice(0, 200) })); }
      finally { clearTimeout(timer); }
    },
  };
}

// Which one to use: via gh or relay as set, or auto (the relay when an endpoint is set, else gh). auto never falls
// back from the relay to gh: a person who set an endpoint never posts under their own account by surprise.
export function pickTransport(c, { version, env = process.env, fetchImpl } = {}) {
  if (c.via === 'local') return { transport: null, why: 'telemetry.via is local: kept on this machine' };
  const order = c.via === 'gh' ? ['gh'] : c.via === 'relay' ? ['relay'] : c.endpoint ? ['relay'] : ['gh'];
  const why = [];
  for (const name of order) {
    const t = name === 'gh' ? ghTransport({ env }) : relayTransport({ endpoint: c.endpoint, version, fetchImpl });
    const a = t.available();
    if (a.ok) return { transport: t, login: a.login || null };
    why.push(a.why);
  }
  return { transport: null, why: why.join('; ') };
}

// Where reports go, in words, for status, preview and the one-time notice.
export function destinationOf(c, { login = null } = {}) {
  if (!c.enabled) return 'nowhere (reports are off)';
  if (c.via === 'local') return 'this machine only (telemetry.via local): nothing is sent';
  const asGh = `public issues on github.com/${REPO} opened with your gh login${login ? ` (${login})` : ''}`;
  const relay = c.endpoint ? `the relay at ${c.endpoint}, which opens public issues on github.com/${REPO} with its own account` : '';
  if (c.via === 'gh') return asGh;
  if (c.via === 'relay') return relay || 'nowhere yet: telemetry.via is relay but no https endpoint is set, so reports wait on this machine';
  return relay || asGh;
}
