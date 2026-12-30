// An open delivery in this checkout that is not ready (delivery/ready.mjs), so a report never calls it ready while its
// plan, review, records or evidence say otherwise. Its missing items are split by owner: what a script or the session
// can do (review, full check, evidence, manual test list, records, a test) is done now, and only what needs the person
// (a pending decision, the OK for a break) is reported as open. A session once fixed a review's findings, listed the
// new review, evidence, manual test and full check as "still missing before the PR" and stopped; asked "Acabou?", it
// asked leave to do them.
//
// The note repeats, up to maxGateAttempts per delivery and session, only for what a finished request owes (OWED: the
// review, the full check, records, evidence, the manual test list, files without a folder or test) and only when the
// delivery is this session's work here (it or its agents wrote files in this checkout, or HEAD moved in this
// checkout since it started). The delivery's plan items and blocks are shown as context, never repeated: a session
// that did a small request in the checkout is not pushed to run the whole delivery. It shows once when only the
// person's or the plan's items are left, when the delivery is not this session's work, or while agent or workflow work
// runs in the background. It comes back only when the session acted since it showed (the tree or the items changed):
// a session that cannot act, or that the person told to stop, is let through. An item the session cannot do here
// goes to the person with `ready.mjs blocked`. A turn that ends asking the person a question (Stop's
// last_assistant_message, Claude Code 2.1.47 and later) is let through without counting, unless the question only asks
// leave for work of the agent's own kinds that the request already covers.
//
// Each delivery answers for its own files (ready.mjs deliveryFiles: its `Files:` lines, plus what this session changed
// since it started that no other delivery names), and an item of the branch's files (a record, a file without a test,
// the full check) already named for another delivery of the same branch in this session is not named again: three
// deliveries in one worktree once got the same twenty items eight times.
import path from 'node:path';
import crypto from 'node:crypto';
import { bumpCounter, readState, writeState, pathKey } from '../../../scripts/lib/hookio.mjs';
import { DELIVERIES, PLUGIN_ROOT as PLUGIN } from '../../../scripts/lib/config.mjs';
import { tryGit, changedFiles } from '../../../scripts/lib/run.mjs';
import { ownBase } from '../../../scripts/lib/branch-start.mjs';
import { listDeliveries } from '../../../scripts/lib/delivery.mjs';
import { sessionWrites } from '../../../scripts/lib/session-work.mjs';
import { readiness, byOwner } from '../../../scripts/delivery/ready.mjs';
import { treeHash } from '../scope.mjs';
import { evidenceSettings, confinedVisual } from '../../../scripts/lib/evidence.mjs';

// What a finished request owes, whatever it was: these repeat. Plan items and blocks are the delivery's.
export const OWED = new Set(['review', 'full check', 'record', 'evidence', 'manual test', 'files']);
// Items that come from the branch's files and read the same for every delivery that answers for them.
const SHARED = new Set(['record', 'files', 'full check']);

// Asking leave, in the person's words or in English: "Quer que eu faça os itens 1 a 4?", "Posso seguir com o teste
// manual?", "Want me to run the full check?".
const LEAVE = [
  /\b(quer|queres|deseja|prefere|gostaria)\s+que\s+eu\b/i,
  /\bposso\s+(seguir|continuar|prosseguir|fazer|come[cç]ar|rodar|executar|ir|subir|abrir|terminar)\b/i,
  /^\s*(\d+[.)]\s*)?((e|ent[aã]o|agora)\s+)?(sigo|continuo|prossigo|fa[cç]o|rodo|subo)\b/i,
  /\b(should|shall|can|may)\s+i\s+(go on|continue|proceed|start|do|run|move on|carry on|finish|open)\b/i,
  /\b(do you\s+)?want\s+me\s+to\b/i,
  /\bwould you like me to\b/i,
  /\b(quieres|desea)\s+que\s+(yo\s+)?(haga|siga|contin[uú]e)\b/i,
];
// A choice between options is a real question ("A ou B?", "keep it or remove it?").
const CHOICE = /\s(ou|or)\s|\//i;
// A step past what was asked, or one with a cost: always the person's call (base rules 4, Questions). Words are
// matched whole, accents included (JavaScript's \b and \w know only ASCII).
const W = String.raw`[\wÀ-ÿ]`;
const words = (src) => new RegExp(`(?<!${W})(?:${src.replaceAll(String.raw`\w`, W)})(?!${W})`, 'i');
const PAST = words(String.raw`commit\w*|push\w*|prs?|pull requests?|merge\w*|mescl\w*|rebase\w*|release\w*|deploy\w*|publi(sh|ca|que)\w*|remo(v|ç)\w*|delet\w*|apag\w*|exclu\w*|break\w*|quebr\w*|pay\w*|pag(ar|ue|amento)\w*|cost\w*|custo\w*|tokens?|access(?!ib)\w*|acesso\w*|permiss\w*|secrets?|segredos?|instal\w*|tags?`);
// "sem commit nem push", "without a push": a step named only to be left out.
const PAST_WORD = String.raw`(?:commit|push|pr|pull request|merge|release|deploy)[a-z]*`;
const WITHOUT = new RegExp(String.raw`(?<!${W})(sem|without|nem|nor|no|n[aã]o)\s+(?:(?:o|a|os|as|the|any)\s+)?${PAST_WORD}(?:\s*(?:,|nem|nor|or|ou|e|and)\s+(?:(?:o|a|os|as|the|any)\s+)?${PAST_WORD})*`, 'gi');
// The agent's own kinds of work, which the request already covers.
const OWN = words(String.raw`review\w*|revis\w*|check\w*|checag\w*|verifica\w*|evidence|evid[eê]ncias?|v[ií]deos?|screenshots?|prints?|tests?|testes?|testar|e2e|roteiros?|servers?|servidor\w*|playgrounds?|storybook|records?|registros?|changelog|specs?|lint\w*|fix(es)?|corre[cç]\w*|corrigir|os itens|os passos|the items|the steps|(itens|items|passos|steps)\s+\d+|\d+\s+(a|to|-|e|and)\s+\d+`);

function isLeave(sentence) {
  if (!LEAVE.some((rx) => rx.test(sentence))) return false;
  const s = sentence.replace(WITHOUT, ' ');
  return !CHOICE.test(s) && !PAST.test(s) && OWN.test(s);
}

// The sentences of a block that ask something: those ending in "?" (after links and inline code are taken out).
const asksOf = (block) => block.split(/\n|(?<=[.!?？])\s+/).map((s) => s.replace(/[\s|*_)"'”’\]]+$/, '')).filter((s) => /[?？]$/.test(s));

// How the turn's last message ends: 'leave' (asks leave for work of the agent's own), 'question' (asks the person
// something), or null. The last paragraph counts: numbered questions end with their recommendation ("... 4 ou 6 px?
// Recomendo 4."); a short closing line after them ("Aguardo sua resposta.") hands over to the paragraph before.
export function endsAsking(text) {
  const plain = String(text || '').replace(/```[\s\S]*?```/g, '').replace(/\r/g, '')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/`([^`\n]*)`/g, (_, c) => c.replace(/[?？]/g, ''));
  const blocks = plain.split(/\n\s*\n/).map((b) => b.replace(/[*_`>#]+/g, '').trim()).filter(Boolean);
  let asks = asksOf(blocks.at(-1) || '');
  if (!asks.length && blocks.length > 1 && blocks.at(-1).length < 120) asks = asksOf(blocks.at(-2));
  if (!asks.length) return null;
  // A real question among them ends the turn rightly; only asks that are all leave count as leave.
  return asks.every(isLeave) ? 'leave' : 'question';
}

// The session did work here: it or its agents wrote files in this checkout (lint-file records), or HEAD moved in this
// checkout since it started.
export function ownWork(input, root) {
  const sid = input.session_id || 'nosession';
  const here = pathKey(root) + path.sep;
  if ([...sessionWrites(sid)].some((f) => f.startsWith(here))) return true;
  const start = readState('session-start', sid);
  if (!start?.head || pathKey(start.root || '') !== pathKey(root)) return false;
  const head = tryGit(['rev-parse', 'HEAD'], root);
  return !!(head && start.head !== head);
}

// Work that wakes the session again when it returns: agents and workflows, not a shell left running (a server).
export const running = (tasks) => Array.isArray(tasks) && tasks.some((t) => t && /agent|workflow|teammate|cloud/i.test(String(t.type || '')) && !/^(completed|done|failed|killed|stopped|cancell?ed)$/i.test(String(t.status || '')));
const item = (i) => `- ${i.kind}: ${i.what} → ${i.fix}`;
const signature = (items) => crypto.createHash('sha1').update(items.map((i) => `${i.kind}|${i.what}`).join('\n')).digest('hex');

export function readyCheck({ input = {}, agentId, root, config, key, gateBase, stop }) {
  if (agentId) return;
  let open = [];
  try { open = listDeliveries(path.join(root, DELIVERIES)); } catch { return; }
  if (!open.length) return;
  const asked = endsAsking(input.last_assistant_message);
  if (asked === 'question') return;
  const max = config.maxGateAttempts ?? 3;
  const own = ownWork(input, root);
  const bg = running(input.background_tasks);
  let tree = null;
  // The session's own start, when it is later than the branch's: the session's changes since then are its own.
  const since = gateBase && gateBase !== ownBase(root, config) ? gateBase : null;
  // Items named for another delivery of this branch in this session (kind and text): not named again on the same tree.
  // Kept per tree, and each with the delivery that named it: after the tree changes they can come back, and one named
  // for a delivery that is no longer open comes back for the others (the key once had no tree, so a shared item never
  // came back for any delivery).
  const branch = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], root) || 'HEAD';
  const openIds = new Set(open.map((d) => d.id));
  let seenKey = null;
  let seen = null;
  const loadSeen = () => {
    if (seen) return;
    tree ??= treeHash(root);
    seenKey = `${key}-${branch}-${tree}`;
    const saved = readState('ready-seen', seenKey, []);
    seen = new Map((Array.isArray(saved) ? saved : []).filter((e) => Array.isArray(e) && openIds.has(e[1])));
  };
  // What this session changed since its start: a delivery none of whose files it touched is not its work to finish.
  const touchedNow = since ? new Set(changedFiles(root, null, since)) : null;
  // What this session changed is one component's look (lib/evidence.mjs confinedVisual): the delivery's evidence and
  // manual test list are named as the delivery's context, not owed by this small change (one screenshot is its proof).
  let smallLook = false;
  try { smallLook = !!touchedNow && confinedVisual([...touchedNow], evidenceSettings(config)); } catch {}
  const LOOK = new Set(['evidence', 'manual test']);
  // Only what comes from the branch's files is shared; the plan, its review, evidence and manual test are each
  // delivery's own, so those keep the delivery's id.
  const sig = (i, id) => (SHARED.has(i.kind) ? `${i.kind}|${i.what}` : `${id}|${i.kind}|${i.what}`);
  for (const d of open) {
    let r;
    try { r = readiness(root, config, d.id, { dir: d.dir, since }); } catch { continue; }
    if (r.ready) continue;
    // Kept for this delivery when it was first named for it; dropped when another delivery named it first.
    const shownHere = new Set(readState('ready-items', `${key}-${d.id}`, []));
    loadSeen();
    r = { ...r, items: r.items.filter((i) => shownHere.has(sig(i, d.id)) || !seen.has(sig(i, d.id)) || seen.get(sig(i, d.id)) === d.id) };
    const { agent, person, checks } = byOwner(r);
    if (!agent.length && !person.length && !checks.length) continue;
    const isOwed = (i) => OWED.has(i.kind) && !(smallLook && LOOK.has(i.kind));
    const owed = agent.filter(isOwed);
    const plan = agent.filter((i) => !isOwed(i));
    const mine = owed.length > 0 && own && !bg && (!touchedNow || (r.files || []).some((f) => touchedNow.has(f)));
    const stateKey = `${key}-${d.id}`;
    tree ??= treeHash(root);
    const now = { tree, items: signature(agent) };
    const last = readState('ready-last', stateKey);
    // Nothing changed since the note showed: the session could not act, was told to stop, or only answered. The note
    // already said what is left; asking leave again for the same work still counts.
    if (last && last.tree === now.tree && last.items === now.items && asked !== 'leave') continue;
    const n = bumpCounter('ready', stateKey);
    if (n > (mine ? max : 1)) continue;
    writeState('ready-last', stateKey, now);
    for (const i of r.items) { if (!seen.has(sig(i, d.id))) seen.set(sig(i, d.id), d.id); shownHere.add(sig(i, d.id)); }
    writeState('ready-items', `${key}-${d.id}`, [...shownHere]);
    writeState('ready-seen', seenKey, [...seen.entries()]);
    const ready = `node "${PLUGIN}/scripts/delivery/ready.mjs" ${d.id}${since ? ` --since ${since.slice(0, 12)}` : ''}`;
    const blocked = `node "${PLUGIN}/scripts/delivery/ready.mjs" blocked ${d.id} "<kind>" --why "<reason>"`;
    const parts = [`Delivery ${d.id} is not ready yet (${mine ? `note ${n} of ${max}: it comes back while work of yours is left and you keep working` : 'this note shows once per delivery'}).`];
    if (owed.length) parts.push(`Yours, owed by the work done here (a script or you can do each one; none needs the person):\n${owed.slice(0, 10).map(item).join('\n')}`);
    if (plan.length) parts.push(`The delivery's plan, as context (do these now when your request is to carry on this delivery; after a smaller request, name them in one line of the report as the delivery's open work):\n${plan.slice(0, 6).map(item).join('\n')}`);
    if (person.length) parts.push(`Needs the person:\n${person.slice(0, 6).map(item).join('\n')}`);
    if (checks.length) parts.push(`To look at:\n${checks.slice(0, 4).map(item).join('\n')}`);
    if (asked === 'leave') parts.push('Your last message asks leave for work of your own that the request already covers (a review, a check, evidence, tests, records): that is not a question (base rule 7). Do the work. A commit, push, PR, merge, a break or a cost is the person\'s call: asking that is a real question and ends the turn.');
    if (owed.length) parts.push(`An item you cannot do here (no browser starts, a service you cannot reach): run \`${blocked}\`; it moves to the person's list with the reason.${owed.some((i) => i.kind === 'evidence') ? ' A visual change where no flow changed (only a look) needs no video: that reason in no-video.md in the evidence folder is enough.' : ''}`);
    parts.push(!own
      ? `This session changed nothing here, so the delivery may be another session's work. If your report speaks of it as ready, do the first group and run \`${ready}\` until it exits 0 first; otherwise say in one line of the full report that it is open.`
      : bg && owed.length
      ? `Work is still running in the background: when it returns, do the first group and run \`${ready}\` until it exits 0 or only the person's items are left. Until then the last message says what is running and what follows it.`
      : owed.length
      ? `Do the first group now, in this turn, then run \`${ready}\` again until it exits 0 or only the person's items are left; do not list them as still open or hand them to the person. ${person.length ? 'Ask the person\'s items in one round (asking-questions) while you do the rest. ' : ''}When the person asked you to stop or pause, or asked only a question or a review, say so and end the turn: this note does not come back while nothing changes. The message that ends the turn is the full report of the request (base rules, "Every request"), closing with what is left for the person, if anything.`
      : `${person.length ? 'Only the person can close their items: ask them in one round (asking-questions), unless you already did, and report' : 'Report'} the delivery as not ready with what is left in the full report of the request (base rules, "Every request"). If your report says it is ready, run \`${ready}\` until it exits 0 first.`);
    stop(parts.join('\n\n'));
  }
}
