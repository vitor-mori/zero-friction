#!/usr/bin/env node
// SubagentStart: subagents do not receive what the main session's SessionStart hook added, so the plugin's agents
// and the agents a workflow starts (run-delivery's check, fix and finalize steps) would work without the base rules.
// This hook gives them the base rules, without the "Every request" section: a subagent does the task its prompt
// gives, to its end, and does not start the request flow again. Claude Code's own read-only agents (Explore, Plan, the web-fetch
// agent) are left alone.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, out, READ_ONLY_BUILTIN } from '../scripts/lib/hookio.mjs';

// The same file and switch as session-start.mjs (an eval run that measures a skill alone sets ZF_CORE_RULES=off).
function readCore(env) {
  if (env.ZF_CORE_RULES === 'off') return '';
  try { return fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'core.md'), 'utf8').trim(); } catch { return ''; }
}

const SKIP = [...READ_ONLY_BUILTIN, 'web-fetch', 'statusline-setup', 'claude-code-guide', 'output-style-setup'];

// The base rules as a subagent reads them, or '' for an agent that does not get them.
export function subagentContext(agentType, env = process.env) {
  if (SKIP.includes(String(agentType || ''))) return '';
  const core = readCore(env);
  if (!core) return '';
  const body = core.replace(/\n## Every request\n[\s\S]*?(?=\n## |$)/, '\n').trim();
  return `${body}\n\n## As a subagent\n\nYou run as a subagent: do the task your prompt gives and return the report it asks for. The main session talks to the person, so a decision only the person can make goes back in your report, not to the person. A step your task covers that needs nothing from the person is done before you return, not left in the report as a next step.`;
}

if (isMain(import.meta.url)) {
  const input = readInput();
  const text = subagentContext(input.agent_type);
  if (text) out({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: text } });
}
