// How a summary leaves the machine: a POST to the relay (dev/telemetry-relay/), which holds its own GitHub token and
// opens or comments on the issue in the plugin's repository with its own account, so no account of the person's is
// used. The plugin's default endpoint is the maintainer's relay; the person can point telemetry.endpoint at another
// https relay, or set it to "" to keep the reports on this machine. No other way out exists: the gh CLI is not used.
import { REPO } from './github.mjs';

export { REPO };

// Network errors that mean the relay was never reached: no route, no name, a proxy that refused the connection.
const UNREACHABLE = /^(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|EPIPE|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY_CONNECTION_FAILED|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT)$/;
const unreachable = (why) => ({ error: `endpoint unreachable (network or proxy): ${why}`.slice(0, 200), unreachable: true });

// What each result says, for flush: `refused` when the relay refused the report itself (it would refuse it again from
// this plugin version), `unreachable` when the answer did not come from the relay at all.
export function classifyResult(r) {
  const error = String(r?.error || '');
  return { ...r, ...(/^report refused/.test(error) ? { refused: true, ...(/relay older than/.test(error) ? { lag: true } : {}) } : {}) };
}

export function relayTransport({ endpoint, version, fetchImpl = globalThis.fetch } = {}) {
  return {
    name: 'relay',
    available() { return /^https:\/\//.test(endpoint || '') && fetchImpl ? { ok: true } : { ok: false, why: 'no https endpoint set (telemetry.endpoint): reports stay on this machine' }; },
    async sendAll(payloads) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      try {
        const res = await fetchImpl(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ schema: 1, plugin: version, reports: payloads }), signal: ctl.signal, redirect: 'error' });
        const body = await res.json().catch(() => null);
        // The relay always answers JSON: a refusal without it is a proxy or a network page in between.
        if (!res.ok && (!body || typeof body !== 'object')) return payloads.map(() => unreachable(`HTTP ${res.status} not from the relay`));
        // A proxy that wants a sign-in or forbids the host (403, 407) may answer JSON too: the relay never sends these.
        if ([403, 407].includes(res.status)) return payloads.map(() => unreachable(`HTTP ${res.status} from a proxy`));
        if (!res.ok) {
          // An answer to the whole post refuses no report of its own: 413 means the batch was too big (the next send
          // takes fewer), anything else (a missing client address, too many, not configured) is tried again when due.
          // Only a result of one report ("report refused: ...") keeps that group out until the version changes.
          const why = String(body.error || `HTTP ${res.status}`).slice(0, 200);
          return payloads.map(() => ({ error: res.status === 413 ? `batch too big (HTTP 413: ${why})`.slice(0, 200) : why, status: res.status, ...(res.status === 413 ? { tooBig: true } : {}) }));
        }
        return payloads.map((p) => classifyResult((body?.results || []).find((r) => r.fp === p.fp) || { error: 'not in the answer' }));
      } catch (e) {
        if (e.name === 'AbortError') return payloads.map(() => unreachable('timed out'));
        const code = e.cause?.code || e.code || '';
        if (UNREACHABLE.test(code) || /fetch failed/i.test(e.message || '')) return payloads.map(() => unreachable(code || String(e.cause?.message || e.message).slice(0, 80)));
        return payloads.map(() => ({ error: String(e.message).slice(0, 200) }));
      } finally { clearTimeout(timer); }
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
