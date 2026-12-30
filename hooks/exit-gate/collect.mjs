// The notes of one stop, held together: each note module calls `add` instead of stopping the turn, and the gate stops
// once with all of them. A session once stopped five times in a row with no change in between, one note each, and
// every stop ran the whole hook and rewrote its report. Each note keeps its own once-per-session bookkeeping, so what
// it shows once still shows once.
import { GO_ON } from './closing.mjs';

const CLOSING = ` ${GO_ON}`;

// A note can declare its own closing (`add(text, { closing })`): the implementer's commit note ends with "This note
// shows once; then return your report.", and the shared "go on with the next step" once followed it and contradicted
// it. The first declared closing then stands in place of the shared one.
// A line of context (`context(text)`: the open deliveries this session's work does not reach) never holds a stop by
// itself: it goes into the message only when a note holds the stop anyway.
export function collector() {
  const list = [];
  const extraLines = [];
  let own = '';
  return {
    add: (text, { closing = '' } = {}) => {
      if (text && String(text).trim()) list.push(String(text).trim());
      if (closing && !own) own = String(closing).trim();
    },
    context: (text) => { const t = String(text || '').trim(); if (t && !extraLines.includes(t)) extraLines.push(t); },
    get size() { return list.length; },
    // One message: the notes in the order they were added, each without the closing words they share, which come once
    // at the end; `extra` (a line for the report, such as a newer plugin version) goes before them. '' with no notes.
    text(extra = '') {
      if (!list.length) return '';
      const closes = list.some((t) => t.endsWith(CLOSING));
      const bodies = list.map((t) => (t.endsWith(CLOSING) ? t.slice(0, -CLOSING.length) : t));
      const parts = bodies.length === 1 ? bodies : [`zero-friction has ${bodies.length} notes for this stop; act on all of them in this turn:`, ...bodies.map((b, i) => `${i + 1}. ${b}`)];
      for (const t of extraLines) parts.push(t);
      if (extra) parts.push(`Also say in the report: ${extra}`);
      if (own) parts.push(own);
      else if (closes) parts.push(GO_ON);
      return parts.join('\n\n');
    },
  };
}
