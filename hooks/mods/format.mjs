// What the two lines and the panes say, as plain data: no engine, no Node, so the node tests read it directly.

// The items a person turns on and off, in the order the settings pane lists them. `key` is the userConfig field in plugin.json
// (a test checks that both lists and the defaults match).
export const ITEMS = [
  { key: 'mods_failed_plugins', label: 'Plugins that failed to load', on: true },
  { key: 'mods_usage', label: 'Plan limits (5-hour, 7-day)', on: true },
  { key: 'mods_context', label: 'Context window (as /context)', on: true },
  { key: 'mods_flow', label: 'Open delivery and running agents', on: true },
  { key: 'mods_branch', label: 'Branch and worktree (not in the desktop app)', on: true },
  { key: 'mods_model', label: 'Model and effort (not in the desktop app)', on: true },
  { key: 'mods_cost', label: 'Session cost (estimate)', on: false },
  { key: 'mods_suggestions', label: 'Suggestions from your most used commands', on: true },
];

export const isOn = (options, key) => {
  const v = options?.[key];
  return typeof v === 'boolean' ? v : !!ITEMS.find((i) => i.key === key)?.on;
};

const WINDOWS = { five_hour: '5h', seven_day: '7d', spend_limit: 'spend' };
export const windowName = (kind) => WINDOWS[kind] || String(kind).replace(/_/g, ' ');

// Theme color of a share: green below 75%, then yellow, then red from 90%.
// Rounded once, so the figure, its color and its reset never disagree.
export const usedOf = (w) => Math.round(w.percentUsed);
// The limits to show. Claude Code knows them only once a reply came in, and forgets them when its process starts again,
// so a window it does not report comes from the last reading of any session (`saved`, marked isOld) until it resets. A
// window past its reset is left out: its figure is of the one before.
export function limitsOf(live, saved, now) {
  const open = (w) => !w.resetsAt || Date.parse(w.resetsAt) > now;
  const kinds = new Set((live || []).map((w) => w.kind));
  const old = (saved || []).filter((w) => w.resetsAt && !kinds.has(w.kind)).map((w) => ({ ...w, isOld: true }));
  return [...(live || []), ...old].filter(open).sort((a, b) => a.kind.localeCompare(b.kind));
}
export const shareText = (w) => `${w.isOld ? '~' : ''}${usedOf(w)}%`;

export const level = (percent) => (percent >= 90 ? 'error' : percent >= 75 ? 'warning' : 'success');

// Model and effort go from light to heavy on the plan's limits, on one scale; an unknown one has no color.
export const modelColor = (m) => [[/haiku/i, 'success'], [/sonnet/i, 'suggestion'], [/opus/i, 'warning'], [/fable|mythos/i, 'claude']].find(([re]) => re.test(m ?? ''))?.[1];
export const effortColor = (e) => ({ low: 'success', medium: 'suggestion', high: 'warning', xhigh: 'claude', max: 'error' })[e];

// The effort before the first request says it: what the settings hold for this model (facts.mjs), or 'default'.
// 'auto' and 'unset' in the environment name no level.
export const effortOf = (saved, model) => (saved ? (/^(auto|unset)$/i.test(saved.env) ? 'default' : saved.env) || saved.byModel[String(model).replace(/\[.*\]$/, '')] || saved.all || 'default' : undefined);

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

// The context in use: { used, max, percent }, or null. `measured` is { window, max, used }, what /context's breakdown
// said while the model's window was `window`: its `max` counts compaction, its `used` is an estimate for before the
// first reply. After a model switch it no longer counts.
export function contextOf(context, measured) {
  const m = measured?.window === context?.window ? measured : null;
  const used = context?.tokens ?? m?.used; const max = m?.max || context?.window;
  return used > 0 && max > 0 ? { used, max, percent: Math.round((used / max) * 100) } : null;
}

const BAR = 10;
// A bar as two cells; anything above zero fills at least one.
const bar = (percent) => {
  const n = percent > 0 ? Math.min(BAR, Math.max(1, Math.round((percent / 100) * BAR))) : 0;
  return [{ text: '█'.repeat(n), color: level(percent) }, { text: '░'.repeat(BAR - n), dim: true }].filter((c) => c.text);
};
const dim = (text) => ({ text, dim: true });
const short = (text, max) => ([...text].length > max ? `${[...text].slice(0, max - 1).join('')}…` : text);

// The two lines: [[part], [part]]. The figures that move go first, what the session works on second. A part is
// { key, action, rank, forms }: `forms` are its cells from roomy to tight, and the highest rank leaves first. A part
// with nothing to say is left out, never a zero. `agents` are the ones running, `viewed` the one on screen.
export function rows({ options, usage, limits = usage?.rateLimits, measured, facts, failed = [], model, effort, agents = [], viewed, now }) {
  const top = []; const bottom = [];
  const add = (row, item, part) => { if (isOn(options, item)) row.push({ key: item, ...part }); };
  if (failed.length) {
    const all = `${failed.slice(0, 2).join(', ')}${failed.length > 2 ? ` +${failed.length - 2}` : ''} failed to load`;
    add(top, 'mods_failed_plugins', { action: 'plugins', rank: 0, forms: [[{ text: all, color: 'error' }], [{ text: all, color: 'error' }], [{ text: `${failed.length} failed`, color: 'error' }]] });
  }
  for (const w of limits || []) {
    const used = usedOf(w); const left = timeLeft(w.resetsAt, now);
    const figure = { text: shareText(w), color: level(used) }; const name = dim(`${windowName(w.kind)} `); const reset = left ? [dim(` ↻ ${left}`)] : [];
    add(top, 'mods_usage', { key: w.kind, action: 'details', rank: 1, forms: [[name, ...bar(used), { text: ' ' }, figure, ...reset], [name, figure, ...reset], [name, figure, ...(used >= 75 ? reset : [])]] });
  }
  const ctx = contextOf(usage?.context, measured);
  if (ctx) {
    const figure = { text: `${ctx.percent}%`, color: level(ctx.percent) }; const size = { text: `${tokens(ctx.used)}/${tokens(ctx.max)} ` };
    add(top, 'mods_context', { action: 'details', rank: 1, forms: [[dim('Context '), ...bar(ctx.percent), { text: ' ' }, size, figure], [dim('Context '), size, figure], [dim('ctx '), figure]] });
  }
  const branch = branchText(facts);
  if (branch) add(bottom, 'mods_branch', { rank: 4, forms: [[dim('Branch '), { text: branch }], [{ text: short(branch, 32) }], [{ text: short(branch, 20) }]] });
  if (model) {
    const name = { text: model.replace(/^claude-/, ''), color: modelColor(model) };
    add(bottom, 'mods_model', { action: 'model', rank: 3, forms: [[dim('Model '), name], [name], [name]] });
    const e = { text: String(effort), color: effortColor(effort) };
    if (effort && effort !== 'none') add(bottom, 'mods_model', { key: 'effort', action: 'effort', rank: 3, forms: [[dim('Effort '), e], [e], [e]] });
  }
  const d = facts?.delivery;
  if (d) {
    const text = { text: deliveryText(d), color: d.pendingDecisions ? 'warning' : d.total && d.done === d.total ? 'success' : 'suggestion' };
    add(bottom, 'mods_flow', { action: 'details', rank: 2, forms: [[dim('Delivery '), text], [text], [text]] });
  }
  if (viewed) add(bottom, 'mods_flow', { key: 'agents', action: 'agent', rank: 2, forms: Array(3).fill([{ text: nextView(agents, viewed).agentId ? 'Next agent' : 'Back to the main session', color: 'suggestion' }]) });
  else if (agents.length) {
    const many = `${agents.length} agent${agents.length > 1 ? 's' : ''}`;
    add(bottom, 'mods_flow', { key: 'agents', action: 'agent', rank: 2, forms: [[dim('Running '), { text: agents.length === 1 ? short(agents[0].description || many, 30) : many, color: 'suggestion' }], [{ text: many, color: 'suggestion' }], [{ text: many, color: 'suggestion' }]] });
  }
  if (usage?.cost?.usd > 0) add(bottom, 'mods_cost', { rank: 5, forms: [[dim('Cost '), { text: costText(usage.cost) }], [{ text: costText(usage.cost) }], [{ text: costText(usage.cost) }]] });
  return [top, bottom].filter((r) => r.length);
}

// Whose transcript a press on the agents part opens: the one after the agent on screen, or the main session ({}).
export function nextView(agents, viewed) {
  const next = agents[viewed ? agents.findIndex((a) => a.id === viewed) + 1 : 0];
  return next ? { agentId: next.id } : {};
}

export const SEP = ' │ ';
const width = (cells) => cells.reduce((n, c) => n + [...c.text].length, 0);
// Each line in the roomiest form that fits `columns`; past the tightest, whole parts leave. With room for one line, both
// share it.
export function layout(list, columns, maxRows = 2) {
  const lines = list.length > maxRows ? [list.flat()] : list;
  return lines.map((line) => {
    let parts = line;
    const at = (i) => parts.map(({ forms, ...p }) => ({ ...p, cells: forms[i] }));
    const fits = (l) => l.reduce((n, p) => n + width(p.cells), 0) + SEP.length * (l.length - 1) <= columns;
    for (let i = 0; i < 3; i++) if (fits(at(i))) return at(i);
    while (parts.length && !fits(at(2))) { const worst = Math.max(...parts.map((p) => p.rank)); const i = parts.findLastIndex((p) => p.rank === worst); parts = parts.filter((_, k) => k !== i); }
    return at(2);
  }).filter((l) => l.length);
}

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
      return { command: c.name, text: `/${c.name} ran ${c.count} times in 30 days. ${has ? 'The zero-friction line above the prompt already shows its main figures; a click on it, or /zf details, shows the rest.' : `/zf can show it on the line: turn on "${ITEMS.find((i) => i.key === item).label}".`}` };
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
