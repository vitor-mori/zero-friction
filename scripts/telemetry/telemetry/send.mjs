// How a summary leaves the machine: a POST to the relay (dev/telemetry-relay/), which holds its own GitHub token and
// opens or comments on the issue in the plugin's repository with its own account, so no account of the person's is
// used. The plugin's default endpoint is the maintainer's relay; the person can point telemetry.endpoint at another
// https relay, or set it to "" to keep the reports on this machine. No other way out exists: the gh CLI is not used.
import { REPO } from './github.mjs';

export { REPO };

export function relayTransport({ endpoint, version, fetchImpl = globalThis.fetch } = {}) {
  return {
    name: 'relay',
    available() { return /^https:\/\//.test(endpoint || '') && fetchImpl ? { ok: true } : { ok: false, why: 'no https endpoint set (telemetry.endpoint): reports stay on this machine' }; },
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

// The relay when an https endpoint is set; none otherwise.
export function pickTransport(c, { version, fetchImpl } = {}) {
  const t = relayTransport({ endpoint: c.endpoint, version, fetchImpl });
  const a = t.available();
  return a.ok ? { transport: t } : { transport: null, why: a.why };
}

// Where reports go, in words, for status, preview and the one-time notice.
export function destinationOf(c) {
  if (!c.enabled) return 'nowhere (reports are off)';
  if (!c.endpoint) return 'this machine only (telemetry.endpoint is empty): nothing is sent';
  return `the relay at ${c.endpoint}, which opens public issues on github.com/${REPO} with its own account (it sees this machine's IP address)`;
}
