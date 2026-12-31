// The turn ends asking the person something that a record already answers (principle 1, dev/PRINCIPLES.md: research
// before asking, rigid about what is recorded). The names in code form in the questions (backticks, Type.member, file
// paths) are looked up with docs/decided.mjs in the decision records, specs and delivery plans' Decided and Limits
// lines; a hit in a record the branch did not add or change since its start stops the turn once, with where they are.
// A session once asked whether twenty Java types should be public, which an ADR from the day before had decided; and
// sessions asked again what another session had already done.
//
// Fast: at most MAX_NAMES names, MAX_FILES record files and BUDGET_MS of reading. Never twice for the same names: each
// name shown is kept for the session, so a question kept after reading the record (it did not answer it) goes through.
import crypto from 'node:crypto';
import { readState, writeState } from '../../../scripts/lib/hookio.mjs';
import { changedFiles } from '../../../scripts/lib/run.mjs';
import { ownBase } from '../../../scripts/lib/branch-start.mjs';
import { findDecided, inCodeForm } from '../../../scripts/docs/decided.mjs';
import { endsAsking } from './ready.mjs';

const MAX_NAMES = 12;
const MAX_FILES = 400;
const BUDGET_MS = 1500;
// A delivery plan line that holds the person's answer or what they said they cannot do.
const PLAN_RECORD = /^\s*[-*]?\s*\**(Decided|Limits):/i;
const FILE_EXT = String.raw`(?:[cm]?[jt]sx?|json|ya?ml|s?css|sass|less|html|java|kt|py|go|rs|md|mdx|vue|svelte|toml|gradle|xml)`;
const PATH = new RegExp(String.raw`(?:[\w@.-]+\/)+[\w.-]+\.${FILE_EXT}(?![\w])|(?<![\w/.-])[\w-]+\.${FILE_EXT}(?![\w])`, 'g');
const MEMBER = /(?<![\w.])[A-Z][A-Za-z0-9_]*(?:\.[A-Za-z_]\w*)+/g;
// A token that reads as code, not as a word of a sentence: a dot, slash, #, _ or @, a capital after the first letter,
// or a digit.
const CODEY = /[./#_@]|[a-z][A-Z]|\d/;
const TOKEN = /^[A-Za-z_@$][\w@$./#:-]*$/;

// The sentences of the message that ask something, with their code kept: lines and sentences ending in "?" once
// inline code and links are left out of the test.
export function questionsOf(text) {
  // Inline code is set aside while splitting, so a "?" or ". " inside it neither ends nor splits a sentence.
  const code = [];
  const plain = String(text || '').replace(/```[\s\S]*?```/g, '').replace(/\r/g, '')
    .replace(/`[^`\n]*`/g, (c) => `\u0000${code.push(c) - 1}\u0000`);
  const back = (u) => u.replace(/\u0000(\d+)\u0000/g, (_, i) => code[Number(i)]);
  return plain.split(/\n|(?<=[.!?？])\s+/)
    .filter((u) => /[?？]$/.test(u.replace(/https?:\/\/\S+/g, '').replace(/\u0000\d+\u0000/g, 'x').replace(/[\s|*_)"'”’\]]+$/, '')))
    .map(back);
}

// The names in code form in a piece of text: backtick spans (the span itself when it is one token, else its tokens that
// read as code), Type.member and file paths outside them; for a qualified name and a path, also the last part when it
// reads as code (`Relay.sendKey` → sendKey, `src/a/tree.scss` → tree.scss).
export function codeNames(text) {
  const out = new Set();
  const add = (n) => {
    const t = String(n).replace(/\(\)$/, '').replace(/^[@'"(]+|[)'",;:.!?]+$/g, '');
    if (t.length > 2 && TOKEN.test(t)) out.add(t);
  };
  const s = String(text || '');
  for (const m of s.matchAll(/`([^`\n]+)`/g)) {
    const tokens = m[1].trim().split(/\s+/);
    if (tokens.length === 1) add(tokens[0]);
    else for (const t of tokens) if (CODEY.test(t)) add(t);
  }
  const rest = s.replace(/`[^`\n]*`/g, ' ').replace(/https?:\/\/\S+/g, ' ');
  for (const m of rest.matchAll(PATH)) add(m[0]);
  for (const m of rest.matchAll(MEMBER)) add(m[0]);
  for (const n of [...out]) {
    const last = n.split(/[/.#]/).filter(Boolean);
    const tail = n.includes('/') ? n.split('/').pop() : last.at(-1);
    if (tail && tail !== n && (n.includes('/') || CODEY.test(tail) || tail.length >= 8)) add(tail);
  }
  return [...out].slice(0, MAX_NAMES);
}

// The hits that count: decisions and specs the branch did not add or change, and Decided or Limits lines of delivery
// plans (the person's answers, wherever the plan was written). Files the message already cites are left out.
export function recordedHits(root, config, names, { message = '', own = [] } = {}) {
  const skip = new Set(own);
  let hits = [];
  try { hits = findDecided(root, names, { config, commits: 0, max: 200, maxFiles: MAX_FILES, budgetMs: BUDGET_MS }); } catch { return []; }
  // A plain word in backticks (`inputs`, `Elements`) is a decision's or spec's answer only where it writes the word as
  // code too: in a sentence it is another thing of the same name (Angular inputs for a question on Nx cache inputs,
  // once). A plan's Decided line counts as written.
  return hits.filter((h) => (h.kind === 'decision' || h.kind === 'spec') ? !skip.has(h.file) : h.kind === 'delivery' && PLAN_RECORD.test(h.text))
    .filter((h) => h.kind === 'delivery' || !/^[A-Za-z]+$/.test(h.term || '') || inCodeForm(h.text, h.term))
    .filter((h) => !String(message).includes(h.file) && !String(message).includes(h.file.split('/').pop()));
}

export function askedCheck({ input = {}, agentId, root, config, key, stop }) {
  if (agentId || input.hook_event_name === 'PreToolUse') return;
  const message = input.last_assistant_message;
  if (endsAsking(message) !== 'question') return;
  const questions = questionsOf(message);
  const names = codeNames(questions.join('\n'));
  if (!names.length) return;
  // Names already shown in this session do not stop the turn again.
  const shown = new Set(readState('asked-shown', key, []));
  const fresh = names.filter((n) => !shown.has(n.toLowerCase()));
  if (!fresh.length) return;
  let own = [];
  try { own = changedFiles(root, null, ownBase(root, config) || undefined); } catch {}
  const hits = recordedHits(root, config, fresh, { message, own });
  for (const n of fresh) shown.add(n.toLowerCase());
  writeState('asked-shown', key, [...shown]);
  if (!hits.length) return;
  const byName = new Map();
  for (const h of hits) {
    const k = h.term.toLowerCase();
    if (!byName.has(k)) byName.set(k, []);
    const list = byName.get(k);
    if (list.length < 2 && !list.some((x) => x.file === h.file)) list.push(h);
  }
  const lines = [...byName.values()].slice(0, 6).map((list) => `- \`${list[0].term}\`: ${list.map((h) => `${h.file}:${h.line} (${h.text.slice(0, 120)})`).join('; ')}`);
  const id = crypto.createHash('sha1').update(fresh.join('|')).digest('hex').slice(0, 8);
  stop(`Your questions name things already in the records (${id}; this note shows once for these names):\n${lines.join('\n')}\n\nRead them; drop the question they answer and cite the record in its place ("decided in <file>"). Ask only what they leave open, with the briefing (what was found, the options, the recommendation). When none is left, carry on with the work instead of asking.`);
}
