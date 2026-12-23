#!/usr/bin/env node
// SubagentStop: zero-friction agents must end with their fixed report shape.
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, block, agentName, bumpCounter, resetCounter } from '../scripts/lib/hookio.mjs';

export const REQUIRED = {
  implementer: ['Done', 'Pending decisions', 'Files', 'Public API changed'],
  reviewer: ['Findings', 'Pending decisions', 'Rules applied'],
  researcher: ['Findings', 'Sources'],
};

function norm(s) { return s.toLowerCase().replace(/[^a-z]/g, ''); }

// Accepts the markdown sections or a JSON object with the same keys (camelCase or spaced).
export function missingSections(agent, message) {
  const need = REQUIRED[agent];
  if (!need) return [];
  const text = message || '';
  const headings = new Set([...text.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map((m) => norm(m[1])));
  let keys = new Set();
  const json = text.match(/\{[\s\S]*\}/);
  if (json) { try { keys = new Set(Object.keys(JSON.parse(json[0])).map(norm)); } catch {} }
  // The run-delivery workflow asks for JSON with `summary` in place of a Done section.
  return need.filter((s) => !headings.has(norm(s)) && !keys.has(norm(s)) && !(norm(s) === 'done' && keys.has('summary')));
}

if (isMain(import.meta.url)) {
  const input = readInput();
  const agent = agentName(input);
  if (!REQUIRED[agent]) process.exit(0);
  const missing = missingSections(agent, input.last_assistant_message);
  const key = `${input.session_id || 'nosession'}-${input.agent_id || agent}`;
  if (!missing.length) { resetCounter('report', key); process.exit(0); }
  if (bumpCounter('report', key) > 2) { resetCounter('report', key); process.exit(0); }
  block(`End with the ${agent} report: sections ${REQUIRED[agent].map((s) => `"## ${s}"`).join(', ')}. Missing: ${missing.join(', ')}. Write "none" in a section that has nothing.`);
}
