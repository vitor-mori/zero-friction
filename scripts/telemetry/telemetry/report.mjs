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
  // Friction in the flow (flow.mjs): one session can be a person's own way of working; two make a pattern.
  repeat: { sessions: 2 },
  loop: { sessions: 2 },
  manual: { sessions: 2 },
  'cut-short': { sessions: 2 },
  exit: null,
};
export const MAX_PER_SEND = 5;
// Which groups go first when more are due than one send takes: what broke, then the plugin refusing or giving up, then
// the friction in the flow, which comes back in nearly every session and would otherwise take every place.
export const PRIORITY = { crash: 0, usage: 1, 'gave-up': 1, loop: 2, 'cut-short': 2, repeat: 3, manual: 3 };
// The counts a report carries are capped, so one failure in a loop cannot make a number that means nothing.
export const MAX_COUNT = 1000;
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

// The groups that meet their rule and have something new since the last report, by PRIORITY and then newest first,
// at most `limit`. A
// group whose issue was closed as not planned (stopped) is not reported again.
export function reportable(groups, state = { groups: {} }, { limit = MAX_PER_SEND } = {}) {
  return groups
    .filter((g) => RULES[g.kind] && g.sessions >= RULES[g.kind].sessions && looksClean(g.signature) && !state.groups?.[g.fp]?.stopped)
    .filter((g) => g.count > (state.groups?.[g.fp]?.reported || 0))
    .sort((a, b) => (PRIORITY[a.kind] ?? 9) - (PRIORITY[b.kind] ?? 9) || (b.lastSeen > a.lastSeen ? 1 : b.lastSeen < a.lastSeen ? -1 : b.count - a.count))
    .slice(0, limit);
}

// The one shape that leaves the machine, sent to the relay. Counts stop at MAX_COUNT; what was reported
// is kept from the group's own count (flush).
export function payloadOf(g, state = { groups: {} }) {
  const before = state.groups?.[g.fp]?.reported || 0;
  const cap = (n) => Math.min(n, MAX_COUNT);
  return {
    fp: g.fp, kind: g.kind, source: g.source, signature: g.signature, frames: g.frames,
    count: cap(g.count), newSince: Math.min(cap(g.count), cap(g.count - before)), sessions: cap(g.sessions), projects: cap(g.projects),
    versions: g.versions, clients: g.clients, platforms: g.platforms, firstSeen: g.firstSeen, lastSeen: g.lastSeen,
  };
}

const KIND_TEXT = { crash: 'crash', usage: 'refused call', 'gave-up': 'gate gave up', repeat: 'repeated call', loop: 'guard or gate in a loop', manual: 'step done by hand', 'cut-short': 'gate cut short' };

// What GitHub would act on in text it renders: a mention, a link to an issue, a cell of a table. The signature has
// none of these already (scrub, looksClean); this holds for the title whatever it is given.
const inert = (s) => String(s).replace(/@/g, '<at>').replace(/#(?=\d)/g, '<n>').replace(/\|/g, '/');

export function issueTitle(p) {
  const sig = p.signature.length > 70 ? `${p.signature.slice(0, 69)}...` : p.signature;
  return inert(`[telemetry] ${KIND_TEXT[p.kind] || p.kind} in ${p.source}: ${sig}`.replace(/[^\x20-\x7e]/g, ''));
}

// The signature goes in a code block of its own, outside the table: inside it GitHub links, mentions and formats
// nothing, and no character of it can end a cell.
const signatureBlock = (p) => `Signature:\n\n\`\`\`text\n${inert(p.signature).replace(/`/g, '')}\n\`\`\``;

function table(p) {
  return [
    signatureBlock(p), '',
    '| | |', '|---|---|',
    `| Kind | ${p.kind} |`, `| Source | \`${p.source}\` |`,
    ...(p.frames?.length ? [`| Frames | ${p.frames.map((f) => `\`${f}\``).join(', ')} |`] : []),
    `| Occurrences | ${p.count} (${p.newSince} new) in ${p.sessions} session(s), ${p.projects} project(s) |`,
    `| Plugin versions | ${p.versions.join(', ')} |`, `| Agents | ${p.clients.join(', ')} |`, `| Systems | ${p.platforms.join(', ')} |`,
    `| Seen | ${p.firstSeen} to ${p.lastSeen} |`,
  ].join('\n');
}

const FOOTER = 'Sent by zero-friction\'s opt-in failure and friction report (`scripts/telemetry/telemetry.mjs`). Paths, names, links, quoted values, keys and numbers are removed on the sending machine before anything leaves it.';

export function issueBody(p, { regressionOf = '' } = {}) {
  return `${regressionOf ? `Seen again after ${regressionOf} was closed.\n\n` : ''}${table(p)}\n\n${FOOTER}\n\nGroup: \`${MARKER}${p.fp}\`\n`;
}

export function commentBody(p) {
  return `${p.newSince} new occurrence(s) since the last report.\n\n${table(p)}\n\nGroup: \`${MARKER}${p.fp}\`\n`;
}
