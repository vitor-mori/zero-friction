// One report onto the plugin's repository through any GitHub client (the gh CLI here, fetch in the relay): a comment
// on the open issue of the same group, or a new issue, pointing to a closed one when the failure came back.
// `api` is { get(path, query), post(path, body) }, each resolving to the parsed JSON or null.
import { MARKER, issueTitle, issueBody, commentBody } from './report.mjs';

export const REPO = 'vitor-mori/zero-friction';

export async function deliver(p, api, { repo = REPO, known = {} } = {}) {
  let issue = null;
  if (known.number) {
    const r = await api.get(`repos/${repo}/issues/${known.number}`);
    if (r?.number) issue = { number: r.number, state: r.state, url: r.html_url };
  }
  if (!issue) {
    const r = await api.get('search/issues', { q: `repo:${repo} is:issue in:body ${MARKER}${p.fp}` });
    // A failed or limited search is not "no issue": opening one then would duplicate the group's issue.
    if (!r || !Array.isArray(r.items)) return { error: 'issue search failed' };
    const items = (r?.items || []).filter((i) => String(i.body || '').includes(`${MARKER}${p.fp}`)).map((i) => ({ number: i.number, state: i.state, url: i.html_url }));
    issue = items.find((i) => i.state === 'open') || items[0] || null;
  }
  if (issue?.state === 'open') {
    const r = await api.post(`repos/${repo}/issues/${issue.number}/comments`, { body: commentBody(p) });
    return r ? { action: 'comment', number: issue.number, url: issue.url } : { error: 'comment failed' };
  }
  const made = await api.post(`repos/${repo}/issues`, { title: issueTitle(p), body: issueBody(p, { regressionOf: issue ? `#${issue.number}` : '' }), labels: ['telemetry'] });
  return made?.number ? { action: 'issue', number: made.number, url: made.html_url } : { error: 'issue not created' };
}
