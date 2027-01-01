#!/usr/bin/env node
// SubagentStart: subagents do not receive what the main session's SessionStart hook added, so the plugin's agents
// and the agents a workflow starts (run-delivery's check, fix and finalize steps) would work without the base rules.
// This hook gives them the base rules, without the "Every request" section: a subagent does the task its prompt
// gives, to its end, and does not start the request flow again. Claude Code's own read-only agents (Explore, Plan, the web-fetch
// agent) are left alone, and so are other plugins' agents (<plugin>:<agent>) and a project's own named agents.
// This plugin's agents (zero-friction:<agent>) always get the rules; the agents the run-delivery workflow starts
// without an agent type (its prepare, check, fix and finalize steps run as general-purpose) get them in a project
// set up with zero-friction, the only place the workflow runs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, out, READ_ONLY_BUILTIN, PLUGIN_AGENT_PREFIX } from '../scripts/lib/hookio.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';

// The same file and switch as session-start.mjs (an eval run that measures a skill alone sets ZF_CORE_RULES=off).
function readCore(env) {
  if (env.ZF_CORE_RULES === 'off') return '';
  try { return fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'core.md'), 'utf8').trim(); } catch { return ''; }
}

const SKIP = [...READ_ONLY_BUILTIN, 'web-fetch', 'statusline-setup', 'claude-code-guide', 'output-style-setup'];

// Whether `cwd` is in a project set up with zero-friction (an invalid config file still counts as set up).
function configuredAt(cwd) {
  try { return loadConfig(cwd).configured; } catch { return true; }
}

// Whether an agent gets the base rules: this plugin's own, or a general-purpose one in a set-up project.
export function getsRules(agentType, cwd = process.cwd()) {
  const t = String(agentType || '');
  if (SKIP.includes(t)) return false;
  if (t.startsWith(PLUGIN_AGENT_PREFIX)) return true;
  if (t && t !== 'general-purpose') return false;
  return configuredAt(cwd);
}

// The base rules as a subagent reads them, or '' for an agent that does not get them.
export function subagentContext(agentType, env = process.env, cwd = process.cwd()) {
  if (!getsRules(agentType, cwd)) return '';
  const core = readCore(env);
  if (!core) return '';
  const body = core.replace(/\n## Every request\n[\s\S]*?(?=\n## |$)/, '\n').trim();
  return `${body}\n\n## As a subagent\n\nYou run as a subagent: do the task your prompt gives and return the report it asks for. The main session talks to the person, so a decision only the person can make goes back in your report, not to the person. A step your task covers that needs nothing from the person is done before you return, not left in the report as a next step.`;
}

if (isMain(import.meta.url)) {
  const input = readInput();
  const text = subagentContext(input.agent_type, process.env, input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  if (text) out({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: text } });
}
