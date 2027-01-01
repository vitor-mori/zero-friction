// What the line and the /zf pane say, as plain data: no engine, no Node, so the node tests read it directly.

// The items a person turns on and off, in the order the line shows them. `key` is the userConfig field in plugin.json
// (a test checks that both lists and the defaults match).
export const ITEMS = [
  { key: 'mods_failed_plugins', label: 'Plugins that failed to load', on: true },
  { key: 'mods_usage', label: 'Plan limits (5-hour, 7-day)', on: true },
  { key: 'mods_context', label: 'Context window (as /context)', on: true },
  { key: 'mods_flow', label: 'Open delivery', on: true },
  { key: 'mods_branch', label: 'Branch and worktree', on: true },
  { key: 'mods_model', label: 'Model', on: false },
  { key: 'mods_cost', label: 'Session cost (estimate)', on: false },
  { key: 'mods_suggestions', label: 'Suggestions from your most used commands', on: true },
];

export const isOn = (options, key) => {
  const v = options?.[key];
  return typeof v === 'boolean' ? v : !!ITEMS.find((i) => i.key === key)?.on;
};

const WINDOWS = { five_hour: '5h', seven_day: '7d', spend_limit: 'spend' };
export const windowName = (kind) => WINDOWS[kind] || String(kind).replace(/_/g, ' ');

// Theme color of a share: none below 75%, then warning, then error from 90%.
// Rounded once, so the figure, its color and its reset never disagree.
export const usedOf = (w) => Math.round(w.percentUsed);
export const level = (percent) => (percent >= 90 ? 'error' : percent >= 75 ? 'warning' : undefined);

export function tokens(n) {
  if (!Number.isFinite(n)) return '?';
  if (n >= 999500) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n));
}

// Time left until an ISO timestamp: "2d 3h", "1h 05m", "12m"; empty when unknown or past.
export function timeLeft(iso, now) {
  const ms = Date.parse(iso ?? '') - now;
  if (!(ms > 0)) return '';
  const min = Math.ceil(ms / 60000);
  const d = Math.floor(min / 1440); const h = Math.floor((min % 1440) / 60); const m = min % 60;
  if (d) return `${d}d ${h}h`;
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

export const costText = (cost) => `~$${Number(cost?.usd ?? 0).toFixed(2)}`;

// Names of what did not load: plugins the engine marks failed, and MCP servers plugins bring that failed.
export function failures(plugins, servers) {
  return [
    ...(plugins || []).filter((p) => p.state === 'failed').map((p) => p.name),
    ...(servers || []).filter((s) => s.scope === 'plugin' && s.state === 'failed').map((s) => `${s.name} (MCP)`),
  ];
}

export function deliveryText(d) {
  if (!d) return '';
  const waiting = d.pendingDecisions ? `, ${d.pendingDecisions} to decide` : '';
  return `${d.id} ${d.done}/${d.total}${waiting}${d.more ? ` +${d.more}` : ''}`;
}

export function branchText(g) {
  if (!g || (!g.branch && !g.worktree)) return '';
  const name = g.branch || 'detached';
  return g.worktree ? `${name} (worktree${g.worktree === g.branch ? '' : ` ${g.worktree}`})` : name;
}

// Share of the window in use, against the window /context uses when known, so the line and the pane agree. `measured` is
// { window, tokens }: what /context used while the model's window was `window`; after a switch it no longer counts.
export function contextPercent(context, measured) {
  if (measured?.tokens > 0 && measured.window === context?.window && Number.isFinite(context?.tokens)) return Math.round((context.tokens / measured.tokens) * 100);
  return context?.percent;
}

// The parts of the line, in order: [{ key, text, color, short }]. A part with nothing to say is left out, never a zero.
export function parts({ options, usage, measured, facts, failed = [], model, now }) {
  const out = [];
  const add = (key, text, color, short) => { if (text && isOn(options, key)) out.push({ key, text, color, ...(short && { short }) }); };
  if (failed.length) add('mods_failed_plugins', `failed: ${failed.slice(0, 2).join(', ')}${failed.length > 2 ? ` +${failed.length - 2}` : ''}`, 'error', `${failed.length} failed (/zf)`);
  for (const w of usage?.rateLimits || []) {
    const used = usedOf(w); const left = used >= 75 ? timeLeft(w.resetsAt, now) : '';
    add('mods_usage', `${windowName(w.kind)} ${used}%${left ? ` (${left})` : ''}`, level(used));
  }
  const ctx = contextPercent(usage?.context, measured);
  if (Number.isFinite(ctx)) add('mods_context', `ctx ${ctx}%`, level(ctx));
  add('mods_flow', deliveryText(facts?.delivery), facts?.delivery?.pendingDecisions ? 'warning' : undefined);
  add('mods_branch', branchText(facts));
  add('mods_model', model);
  if (usage?.cost?.usd > 0) add('mods_cost', costText(usage.cost));
  return out;
}

// Parts that fit in `columns`, a whole part at a time: the last ones go first. Long names of failed plugins give way to
// their count before the limits or the context go.
const SEP = 3;
const CORE = ['mods_usage', 'mods_context'];
export function fit(list, columns) {
  const whole = head(list, columns);
  if (list.every((p) => !CORE.includes(p.key) || whole.includes(p))) return whole;
  return head(list.map((p) => (p.short ? { ...p, text: p.short } : p)), columns);
}
function head(list, columns) {
  const out = []; let used = 0;
  for (const p of list) {
    const need = [...p.text].length + (out.length ? SEP : 0);
    if (used + need > columns) break;
    out.push(p); used += need;
  }
  return out;
}

// Rows an own status line already takes under the prompt.
export const rowsOf = (text) => (text ? String(text).replace(/\n+$/, '').split('\n').length : 0);

// Items of the line that answer a built-in command, so the suggestion is to look at the line instead.
export const COVERED = { usage: 'mods_usage', cost: 'mods_cost', context: 'mods_context', plugins: 'mods_failed_plugins' };

const DAY = 86400000;
// One suggestion at most, or null: nothing within 7 days of the last one, never the same command twice, and only for a
// command run often. `seen` is what the store holds: { at, commands }.
export function suggestion({ options, commands, seen, now, min = 15 }) {
  if (seen && now - seen.at < 7 * DAY) return null;
  for (const c of commands || []) {
    if (c.count < min || seen?.commands?.includes(c.name)) continue;
    const item = COVERED[c.name];
    if (item) {
      const has = isOn(options, item);
      return { command: c.name, text: `/${c.name} ran ${c.count} times in 30 days. ${has ? 'The zero-friction line already shows its main figures; /zf has the details.' : `/zf can show it on the line: turn on "${ITEMS.find((i) => i.key === item).label}".`}` };
    }
    return { command: c.name, text: `/${c.name} ran ${c.count} times in 30 days. /zf puts it one press away, or ask Claude "make a mod for /${c.name}".` };
  }
  return null;
}

// The pane as text, for a session where nothing draws (claude -p, or a surface with no panes).
export function summary({ usage, facts, failed, commands, model, now }) {
  const lines = [];
  if (failed.length) lines.push(`Failed to load: ${failed.join(', ')}`);
  for (const w of usage?.rateLimits || []) { const left = timeLeft(w.resetsAt, now); lines.push(`Limit ${windowName(w.kind)}: ${usedOf(w)}% used${left ? `, resets in ${left}` : ''}`); }
  const b = usage?.context?.breakdown;
  if (b) {
    lines.push(`Context: ${tokens(b.totalTokens)} of ${tokens(b.maxTokens)} (${b.percentage}%, estimate)`);
    for (const c of contextRows(b)) lines.push(`  ${c.name}: ${tokens(c.tokens)}`);
  }
  if (usage?.cost?.usd > 0) lines.push(`Session cost: ${costText(usage.cost)} (estimate at API prices, not a bill)`);
  if (model) lines.push(`Model: ${model}`);
  if (branchText(facts)) lines.push(`Branch: ${branchText(facts)}`);
  if (facts?.delivery) lines.push(`Delivery: ${deliveryText(facts.delivery)}${facts.delivery.next ? `, next: ${facts.delivery.next}` : ''}`);
  if (commands?.length) lines.push(`Most used commands (30 days): ${commands.map((c) => `/${c.name} ${c.count}`).join(', ')}`);
  return lines.join('\n') || 'Nothing to show yet: limits and context come with the first reply.';
}

// The breakdown's categories that hold tokens, free space and reserved buffer left out, heaviest first.
export function contextRows(breakdown) {
  return (breakdown?.categories || []).filter((c) => c.tokens > 0 && !/free|buffer|deferred/i.test(`${c.kind ?? ''} ${c.name ?? ''}`)).sort((a, b) => b.tokens - a.tokens);
}
