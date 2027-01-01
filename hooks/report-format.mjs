#!/usr/bin/env node
// zero-friction agents must end with their fixed report shape. Two ways a subagent hands its report back:
// - PreToolUse on SubagentHandback (Claude Code v2.1.271+, a subagent with that tool, as in auto mode): the report
//   is tool_input.message. A report without the sections is denied, with the missing ones as the reason, so the
//   agent fixes it and calls the tool again. A report that passes leaves a mark for SubagentStop.
// - SubagentStop: the report is last_assistant_message, for an agent with no handback tool. After a handback
//   (Claude Code v2.1.271+; documented again for v2.1.353) that field holds only the agent's closing words, not the
//   report, so the check passes when a handback was used: the mark above, or a passing SubagentHandback call in the
//   agent's transcript. Both checks stay: the mark exists only when the PreToolUse hook saw the handback.
import fs from 'node:fs';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, block, deny, agentName, bumpCounter, resetCounter, stateFile } from '../scripts/lib/hookio.mjs';
import { record } from '../scripts/telemetry/telemetry/record.mjs';

export const REQUIRED = {
  implementer: ['Done', 'Pending decisions', 'Files', 'Public API changed'],
  reviewer: ['Findings', 'Pending decisions', 'Rules applied'],
  researcher: ['Findings', 'Sources'],
};

export const HANDBACK_TOOL = 'SubagentHandback';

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

// The message of the last SubagentHandback call in a transcript (JSON lines), or null. Reads the end of the file
// only: the handback is the agent's last tool call.
export function lastHandback(transcriptPath, maxBytes = 512 * 1024) {
  let text;
  try {
    const fd = fs.openSync(transcriptPath, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const start = Math.max(0, size - maxBytes);
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      text = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch { return null; }
  let found = null;
  for (const line of text.split('\n')) {
    if (!line.includes(HANDBACK_TOOL)) continue;
    let entry; try { entry = JSON.parse(line); } catch { continue; }
    const content = entry?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const c of content) if (c?.type === 'tool_use' && c.name === HANDBACK_TOOL && typeof c.input?.message === 'string') found = c.input.message;
  }
  return found;
}

// The mark a passing handback leaves, in the same folder and naming as the other hook records (stateFile).
const markFile = (key) => stateFile('handback', key);

if (isMain(import.meta.url)) {
  const input = readInput();
  const agent = agentName(input);
  if (!REQUIRED[agent]) process.exit(0);
  const key = `${input.session_id || 'nosession'}-${input.agent_id || agent}`;
  const advice = `sections ${REQUIRED[agent].map((s) => `"## ${s}"`).join(', ')}`;

  if (input.hook_event_name === 'PreToolUse' || input.tool_name === HANDBACK_TOOL) {
    if (input.tool_name !== HANDBACK_TOOL) process.exit(0);
    const missing = missingSections(agent, input.tool_input?.message);
    if (missing.length && bumpCounter('report', key) <= 2) {
      deny(`The ${agent} report needs ${advice}. Missing: ${missing.join(', ')}. Write "none" in a section that has nothing, then call ${HANDBACK_TOOL} again with the whole report.`);
    }
    resetCounter('report', key);
    try { fs.writeFileSync(markFile(key), '{}'); } catch {}
    process.exit(0);
  }

  // SubagentStop.
  let handedBack = false;
  try { fs.unlinkSync(markFile(key)); handedBack = true; } catch {}
  if (handedBack) { resetCounter('report', key); process.exit(0); }
  const missing = missingSections(agent, input.last_assistant_message);
  if (!missing.length) { resetCounter('report', key); process.exit(0); }
  const handback = input.agent_transcript_path ? lastHandback(input.agent_transcript_path) : null;
  if (handback !== null && !missingSections(agent, handback).length) { resetCounter('report', key); process.exit(0); }
  if (bumpCounter('report', key) > 2) {
    resetCounter('report', key);
    record({ kind: 'gave-up', source: 'hooks/report-format.mjs', signature: `${agent} report still missing ${missing.join(', ')} after 2 attempts` }, { cwd: input.cwd || process.cwd(), session: input.session_id, client: input.client });
    process.exit(0);
  }
  block(`End with the ${agent} report: ${advice}. Missing: ${missing.join(', ')}. Write "none" in a section that has nothing.`);
}
