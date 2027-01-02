#!/usr/bin/env node
// Checks skills and agent files against the authoring rules that need no model.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';

// A file saved with Windows line ends (\r\n) is read as \n.
export function frontmatter(text) {
  const m = String(text ?? '').replace(/\r\n?/g, '\n').match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!m) return null;
  const out = {};
  let key = null;
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
    // A block value (>- or |) starts on the next lines, so its indicator is not part of the text.
    if (kv) { key = kv[1]; out[key] = /^[|>][-+]?\d*$/.test(kv[2].trim()) ? '' : kv[2].replace(/^["']|["']$/g, ''); }
    else if (key && /^\s+/.test(line)) out[key] = (out[key] ? out[key] + ' ' : '') + line.trim();
  }
  return out;
}

// Strict YAML readers (Codex, Gemini CLI, Agent Skills tools) reject or misread a plain (unquoted) value that holds
// ": " (or ends in ":"), " #" (the rest becomes a comment) or starts with an indicator character; Claude Code's own
// reader is lenient, so the file still loads there and the mistake goes unseen. Quoted and block (| or >) values are fine.
const INDICATOR_START = /^(?:[-?:](?:\s|$)|[,[\]{}#&*!%@`])/;
export function unsafePlainValues(text) {
  const m = String(text ?? '').replace(/\r\n?/g, '\n').match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!m) return [];
  const out = [];
  const check = (value, key, line, first) => {
    if (/:(?:\s|$)/.test(value)) out.push({ line, key, why: 'has ": "' });
    else if (/(?:^|\s)#/.test(value) && !(first && value.startsWith('#'))) out.push({ line, key, why: 'has " #"' });
    else if (first && INDICATOR_START.test(value)) out.push({ line, key, why: `starts with "${value[0]}"` });
  };
  let plain = null;
  m[1].split('\n').forEach((line, i) => {
    const kv = line.match(/^([A-Za-z_-]+):(?:\s+(.*))?$/);
    if (kv) {
      const value = (kv[2] ?? '').trim();
      plain = value && !/^["'|>]/.test(value) ? kv[1] : null;
      if (plain) check(value, plain, i + 2, true);
    } else if (plain && /^\s+\S/.test(line)) check(line.trim(), plain, i + 2, false);
    else plain = null;
  });
  return out;
}

// Relative links in Markdown text, outside code: web links, mail, anchors and ${VARIABLE} paths are left out.
export function localLinks(text) {
  const bare = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  return [...bare.matchAll(/\]\(<?([^)>\s]+)>?(?:\s+"[^"]*")?\)/g)].map((m) => m[1])
    .filter((l) => l && !l.startsWith('#') && !/^[a-z][a-z0-9+.-]*:/i.test(l) && !l.includes('${') && !l.startsWith('/'));
}

// Shorter is better for discovery: the skill listing is about 1% of the context window, and the plugin's
// descriptions aim at about 300 characters, so 600 leaves room before the warning.
export const DESCRIPTION_SOFT_MAX = 600;
export const BODY_TOKEN_SOFT_MAX = 5000;
const INJECTION_LEVEL = 'error';

// Claude Code's dynamic context: an inline !`cmd` (the "!" at the start of a line or after whitespace) and a fence
// that opens with ```! run before the skill reaches the model. Text inside an ordinary fenced block is left out.
export function shellInjections(body) {
  const out = [];
  let fence = null;
  body.split('\n').forEach((line, i) => {
    const open = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) { if (open && open[1][0] === fence[0] && open[1].length >= fence.length && !open[2].trim()) fence = null; return; }
    if (open) {
      fence = open[1];
      if (open[1][0] === '`' && open[2].trim().startsWith('!')) out.push({ line: i + 1, form: `a fence opened with ${open[1]}!` });
      return;
    }
    if (/(^|\s)!`[^`\n]+`/.test(line)) out.push({ line: i + 1, form: '"!`...`"' });
  });
  return out;
}

// Fields Claude Code reads (docs read 2027-01-01); an unknown key is usually a typo (allowed_tools) and is ignored
// without an error, so the setting the author meant never applies.
export const SKILL_KEYS = new Set(['name', 'description', 'when_to_use', 'argument-hint', 'arguments', 'disable-model-invocation', 'user-invocable', 'allowed-tools', 'disallowed-tools', 'model', 'effort', 'context', 'agent', 'background', 'hooks', 'paths', 'shell', 'metadata', 'license', 'compatibility', 'version']);
export const AGENT_KEYS = new Set(['name', 'description', 'tools', 'disallowedTools', 'model', 'permissionMode', 'maxTurns', 'autoCompactWindow', 'skills', 'mcpServers', 'hooks', 'memory', 'background', 'omitClaudeMd', 'effort', 'isolation', 'color', 'initialPrompt', 'experimental']);
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const MODEL = /^(inherit|sonnet|opus|haiku|fable|claude-[a-z0-9.-]+(\[1m\])?)$/;

export function frontmatterFields(fm, kind) {
  const out = [];
  const known = kind === 'agent' ? AGENT_KEYS : SKILL_KEYS;
  for (const k of Object.keys(fm)) if (!known.has(k)) out.push(['warning', `frontmatter key "${k}" is not one Claude Code reads for ${kind === 'agent' ? 'agents' : 'skills'}, so it is ignored (a typo for ${kind === 'agent' ? 'disallowedTools or maxTurns' : 'allowed-tools or disable-model-invocation'}?)`]);
  if (fm.effort !== undefined && !EFFORTS.includes(fm.effort)) out.push(['error', `effort "${fm.effort}" is not one of ${EFFORTS.join(', ')}`]);
  if (fm.model !== undefined && !MODEL.test(fm.model)) out.push(['error', `model "${fm.model}" is not inherit, an alias (sonnet, opus, haiku, fable) or a claude- model id`]);
  if (kind === 'skill' && fm.effort !== undefined && fm.context !== 'fork') out.push(['warning', 'effort on a skill Claude loads by itself holds for the rest of the turn and overrides the person\'s own level; use it only with context: fork, where it sets the fork\'s effort']);
  if (kind === 'skill' && fm.model !== undefined && fm.context !== 'fork') out.push(['warning', 'model on a skill applies only when the person runs /name; when Claude loads it the session keeps its model']);
  if (kind === 'agent' && (fm.hooks !== undefined || fm.mcpServers !== undefined || fm.permissionMode !== undefined || fm.initialPrompt !== undefined)) out.push(['warning', 'hooks, mcpServers, permissionMode and initialPrompt are ignored in an agent that ships in a plugin; they work in a project\'s .claude/agents/']);
  if (fm.maxTurns !== undefined && !/^\d+$/.test(fm.maxTurns)) out.push(['error', `maxTurns "${fm.maxTurns}" is not a whole number`]);
  return out;
}

const isGerund = (name) => /^[a-z0-9]+ing(-[a-z0-9]+)*$/.test(name) || name.split('-').some((w, i) => i === 0 && w.endsWith('ing'));

// A project's own skill (<root>/.claude/skills/<name>/SKILL.md, a stack skill's "This project" section among them)
// may link the project's decision records and specs: the AGENTS block of zero-friction sends what a session learns
// there. The folders from the project's paths.decisions and paths.specs (docs/adr and docs/specs by default); none
// for a skill anywhere else.
export function projectDocDirs(file) {
  const dir = path.resolve(path.dirname(file));
  const skills = path.dirname(dir);
  if (path.basename(skills) !== 'skills' || path.basename(path.dirname(skills)) !== '.claude') return [];
  const root = path.dirname(path.dirname(skills));
  let paths = {};
  try { paths = JSON.parse(fs.readFileSync(path.join(root, '.zero-friction', 'config.json'), 'utf8')).paths || {}; } catch {}
  return [paths.decisions || 'docs/adr', paths.specs || 'docs/specs'].filter((p) => typeof p === 'string' && p).map((p) => path.resolve(root, p));
}

export function lintFile(file, kind) {
  const issues = [];
  const add = (level, msg) => issues.push({ file, level, msg });
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const fm = frontmatter(text);
  if (!fm) add('error', 'missing frontmatter');
  else {
    for (const hit of unsafePlainValues(text)) add('error', `line ${hit.line}: the unquoted ${hit.key} ${hit.why}, which strict YAML (Codex, Gemini CLI, Agent Skills tools) rejects or misreads, so the file may be skipped there; reword it (", " or " — " in place of ": ") or quote the value`);
    for (const [level, msg] of frontmatterFields(fm, kind)) add(level, msg);
    if (!fm.name) add('error', 'frontmatter has no name');
    if (!fm.description) add('error', 'frontmatter has no description');
    if (fm.description && fm.description.length > 1024) add('error', `description is ${fm.description.length} characters (max 1024)`);
    if (fm.description && !/\bNot for\b/i.test(fm.description)) add('error', 'description does not say "Not for ..."');
    if (kind === 'skill' && fm.name) {
      if (fm.name !== path.basename(path.dirname(file))) add('error', `name "${fm.name}" does not match folder "${path.basename(path.dirname(file))}"`);
      // Hard rule from the Agent Skills spec: lowercase letters, digits and hyphens, up to 64 characters.
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name) || fm.name.length > 64) add('error', `name "${fm.name}" must be lowercase letters, digits and hyphens, up to 64 characters`);
      // Anthropic's best practices suggest a gerund (processing-pdfs) and accept a noun phrase (pdf-processing) or an
      // imperative (process-pdfs), so this is a suggestion, never a failure.
      else if (!isGerund(fm.name)) add('warning', `name "${fm.name}" is not a gerund; a gerund such as writing-specs is suggested, a noun phrase or imperative also works`);
    }
    if (fm.description && /\b(I|you|we)\b/.test(fm.description.split('.')[0])) add('warning', 'description should be in third person');
    // Claude Code shows < and > in a description as &lt; and &gt;, so a placeholder like <branch> reads as noise.
    if (fm.description && /[<>]/.test(fm.description)) add('error', 'description has < or >, which Claude Code shows as &lt; and &gt;: write [name] or plain words instead');
    // The skill listing is about 1% of the context window and drops descriptions when it overflows; Codex lists
    // names only by default. A long description is the first to cost a skill its trigger words.
    if (fm.description && fm.description.length > DESCRIPTION_SOFT_MAX && fm.description.length <= 1024) add('warning', `description is ${fm.description.length} characters; past ${DESCRIPTION_SOFT_MAX} a description is more likely to be dropped from a full skill listing; put the trigger words first`);
  }
  if (lines.length >= 500) add('error', `${lines.length} lines (keep under 500; move detail to references/)`);
  const caps = text.replace(/```[\s\S]*?```/g, '').match(/\b(ALWAYS|NEVER|MUST)\b/g);
  if (caps) add('error', `all-caps ${[...new Set(caps)].join('/')}: explain why instead, or enforce it in a hook`);
  const body = fm ? text.replace(/^---\n[\s\S]*?\n---\n/, '') : text;
  const bodyStart = text.length === body.length ? 0 : text.slice(0, text.length - body.length).split('\n').length - 1;
  for (const hit of shellInjections(body)) add(INJECTION_LEVEL, `line ${hit.line + bodyStart}: ${hit.form} runs as a shell command when Claude Code loads the file, and a failing command stops the skill from loading; put it in a fenced code block or drop the "!"`);
  // agentskills.io suggests keeping the SKILL.md body under about 5,000 tokens; characters / 4 is the usual estimate.
  const tokens = Math.round(body.length / 4);
  if (kind === 'skill' && tokens > BODY_TOKEN_SOFT_MAX) add('warning', `body is about ${tokens} tokens (characters / 4); keep it under about ${BODY_TOKEN_SOFT_MAX} and move detail to references/`);
  if (kind === 'skill') {
    const dir = path.resolve(path.dirname(file));
    const docs = projectDocDirs(file);
    // A link with an anchor (#section) points into another file on purpose; it is checked for existence only.
    for (const link of localLinks(text)) {
      const file = link.split('#')[0];
      const target = path.resolve(dir, file);
      if (!fs.existsSync(target)) add('error', `broken link ${link}`);
      else if (file === link && link.endsWith('.md') && !target.startsWith(dir + path.sep) && !docs.some((d) => target.startsWith(d + path.sep))) add('warning', `link ${link} leaves the skill folder`);
    }
    const refs = path.join(dir, 'references');
    if (fs.existsSync(refs)) for (const r of fs.readdirSync(refs).filter((f) => f.endsWith('.md'))) {
      const rt = fs.readFileSync(path.join(refs, r), 'utf8').replace(/\r\n/g, '\n');
      const rl = rt.split('\n').length;
      if (rl > 100 && !/^##?\s+(Contents|Table of contents)/im.test(rt)) add('error', `references/${r} has ${rl} lines and no table of contents`);
      for (const link of localLinks(rt)) {
        const file = link.split('#')[0];
        if (!fs.existsSync(path.resolve(refs, file))) add('error', `references/${r} has a broken link ${link}`);
        else if (file === link && link.endsWith('.md')) add('warning', `references/${r} links to ${link}: keep references one level deep`);
      }
      if (!text.includes(`references/${r}`)) add('warning', `references/${r} is not linked from SKILL.md`);
    }
  }
  return issues;
}

export function collect(target) {
  const st = fs.statSync(target);
  if (st.isFile()) return [{ file: target, kind: target.endsWith('SKILL.md') ? 'skill' : 'agent' }];
  if (fs.existsSync(path.join(target, 'SKILL.md'))) return [{ file: path.join(target, 'SKILL.md'), kind: 'skill' }];
  const out = [];
  for (const e of fs.readdirSync(target, { withFileTypes: true })) {
    const p = path.join(target, e.name);
    if (e.isDirectory() && fs.existsSync(path.join(p, 'SKILL.md'))) out.push({ file: path.join(p, 'SKILL.md'), kind: 'skill' });
    else if (e.isFile() && e.name.endsWith('.md') && path.basename(target) === 'agents') out.push({ file: p, kind: 'agent' });
  }
  return out;
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json']);
  if (!_.length) { console.error('Usage: lint-skill.mjs <skill-dir|skills-dir|agents-dir|file>... [--json]'); process.exit(2); }
  const issues = _.flatMap((t) => collect(t)).flatMap(({ file, kind }) => lintFile(file, kind));
  const errors = issues.filter((i) => i.level === 'error');
  if (flags.json) console.log(JSON.stringify(issues, null, 2));
  else if (!issues.length) console.log('All files pass.');
  else for (const i of issues) console.log(`${i.level}: ${i.file}: ${i.msg}`);
  process.exit(errors.length ? 1 : 0);
}
