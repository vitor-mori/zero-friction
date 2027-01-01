// From the local events to what would be sent: groups of the same failure, the ones worth an issue, and the text of
// each issue or comment. The summary carries counts and lists of versions and systems, never a session, a project
// or a date finer than the day.
import { looksClean } from './sanitize.mjs';

// When a group is worth reporting. exit stays local: many scripts end with an error on purpose (a key not found,
// a delivery not ready), so only improving-friction reads those, on this machine.
export const RULES = {
  crash: { sessions: 1 },
  usage: { sessions: 2 },
  'gave-up': { sessions: 2 },
  exit: null,
};
export const MAX_PER_SEND = 5;
export const MARKER = 'zf-telemetry-';

const uniq = (xs) => [...new Set(xs.filter(Boolean))].sort();

export function groupEvents(events) {
  const by = new Map();
  for (const e of events) {
    if (!e?.fp) continue;
    const g = by.get(e.fp) || { fp: e.fp, kind: e.kind, source: e.source, signature: e.sig, frames: e.frames || [], count: 0, sessions: new Set(), projects: new Set(), versions: new Set(), clients: new Set(), platforms: new Set(), firstSeen: e.t, lastSeen: e.t };
    g.count += 1;
    if (e.s) g.sessions.add(e.s);
    if (e.p) g.projects.add(e.p);
    g.versions.add(e.v); g.clients.add(e.client); g.platforms.add(e.os);
    if (e.t < g.firstSeen) g.firstSeen = e.t;
    if (e.t > g.lastSeen) g.lastSeen = e.t;
    by.set(e.fp, g);
  }
  return [...by.values()].map((g) => ({
    ...g,
    sessions: Math.max(g.sessions.size, g.count ? 1 : 0), projects: g.projects.size,
    versions: uniq([...g.versions]), clients: uniq([...g.clients]), platforms: uniq([...g.platforms]),
  }));
}

// The groups that meet their rule and have something new since the last report, newest first, at most `limit`.
export function reportable(groups, state = { groups: {} }, { limit = MAX_PER_SEND } = {}) {
  return groups
    .filter((g) => RULES[g.kind] && g.sessions >= RULES[g.kind].sessions && looksClean(g.signature))
    .filter((g) => g.count > (state.groups?.[g.fp]?.reported || 0))
    .sort((a, b) => (b.lastSeen > a.lastSeen ? 1 : b.lastSeen < a.lastSeen ? -1 : b.count - a.count))
    .slice(0, limit);
}

// The one shape that leaves the machine, for gh and for the relay alike.
export function payloadOf(g, state = { groups: {} }) {
  const before = state.groups?.[g.fp]?.reported || 0;
  return {
    fp: g.fp, kind: g.kind, source: g.source, signature: g.signature, frames: g.frames,
    count: g.count, newSince: g.count - before, sessions: g.sessions, projects: g.projects,
    versions: g.versions, clients: g.clients, platforms: g.platforms, firstSeen: g.firstSeen, lastSeen: g.lastSeen,
  };
}

const KIND_TEXT = { crash: 'crash', usage: 'refused call', 'gave-up': 'gate gave up' };

export function issueTitle(p) {
  const sig = p.signature.length > 70 ? `${p.signature.slice(0, 69)}…` : p.signature;
  return `[telemetry] ${KIND_TEXT[p.kind] || p.kind} in ${p.source}: ${sig}`.replace(/[^\x20-\x7e]/g, '');
}

function table(p) {
  return [
    '| | |', '|---|---|',
    `| Kind | ${p.kind} |`, `| Source | \`${p.source}\` |`, `| Signature | \`${p.signature}\` |`,
    ...(p.frames?.length ? [`| Frames | ${p.frames.map((f) => `\`${f}\``).join(', ')} |`] : []),
    `| Occurrences | ${p.count} (${p.newSince} new) in ${p.sessions} session(s), ${p.projects} project(s) |`,
    `| Plugin versions | ${p.versions.join(', ')} |`, `| Agents | ${p.clients.join(', ')} |`, `| Systems | ${p.platforms.join(', ')} |`,
    `| Seen | ${p.firstSeen} to ${p.lastSeen} |`,
  ].join('\n');
}

const FOOTER = 'Sent by zero-friction\'s opt-in failure report (`scripts/telemetry/telemetry.mjs`). Paths, names, links, quoted values, keys and numbers are removed on the sending machine before anything leaves it.';

export function issueBody(p, { regressionOf = '' } = {}) {
  return `${regressionOf ? `Seen again after ${regressionOf} was closed.\n\n` : ''}${table(p)}\n\n${FOOTER}\n\nGroup: \`${MARKER}${p.fp}\`\n`;
}

export function commentBody(p) {
  return `${p.newSince} new occurrence(s) since the last report.\n\n${table(p)}\n\nGroup: \`${MARKER}${p.fp}\`\n`;
}
