// One report onto the plugin's repository through a GitHub client (fetch in the relay, dev/telemetry-relay/): a comment
// on the open issue of the same group, or a new issue, pointing to a closed one when the failure came back. A group
// whose issue was closed as not planned, or labelled wontfix, is not reported again ({ action: 'stopped' }).
// `api` is { get(path, query), post(path, body) }, each resolving to the parsed JSON or null.
import { MARKER, issueTitle, issueBody, commentBody } from './report.mjs';

export const REPO = 'vitor-mori/zero-friction';

const validNumber = (n) => Number.isInteger(n) && n > 0;
const issueOf = (r) => ({ number: r.number, state: r.state, url: r.html_url, declined: r.state === 'closed' && (r.state_reason === 'not_planned' || (r.labels || []).some((l) => /^wontfix$/i.test(typeof l === 'string' ? l : l?.name || ''))) });

export async function deliver(p, api, { repo = REPO, known = {} } = {}) {
  let last = null;
  if (validNumber(known.number)) {
    const r = await api.get(`repos/${repo}/issues/${known.number}`);
    if (validNumber(r?.number)) last = issueOf(r);
  }
  let open = last?.state === 'open' ? last : null;
  if (!open) {
    // The group's issue is closed or unknown: another open one with the marker (reopened as a new issue, or opened
    // by another machine) gets the comment instead of a second "seen again".
    const r = await api.get('search/issues', { q: `repo:${repo} is:issue in:body ${MARKER}${p.fp}` });
    // A failed or limited search is not "no issue": opening one then would duplicate the group's issue.
    if (!r || !Array.isArray(r.items)) return { error: 'issue search failed' };
    const items = r.items.filter((i) => validNumber(i?.number) && String(i.body || '').includes(`${MARKER}${p.fp}`)).map(issueOf).sort((a, b) => b.number - a.number);
    open = items.find((i) => i.state === 'open') || null;
    if (!last) last = items[0] || null;
  }
  if (open) {
    const r = await api.post(`repos/${repo}/issues/${open.number}/comments`, { body: commentBody(p) });
    return r ? { action: 'comment', number: open.number, url: open.url } : { error: 'comment failed' };
  }
  if (last?.declined) return { action: 'stopped', number: last.number, url: last.url };
  const made = await api.post(`repos/${repo}/issues`, { title: issueTitle(p), body: issueBody(p, { regressionOf: last ? `#${last.number}` : '' }), labels: ['telemetry'] });
  return validNumber(made?.number) ? { action: 'issue', number: made.number, url: made.html_url } : { error: 'issue not created' };
}
