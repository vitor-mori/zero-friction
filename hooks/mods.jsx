// The plugin's mods for Claude Code: two lines above the prompt with limits, context and state, whose parts open what
// they talk about; the /zf pane with the switches; a pane with the details; and a rare suggestion from the commands run
// most. Claude Code alone loads this file, through hooks/mods.json named in .claude-plugin/plugin.json. Nothing here
// writes to the conversation, and the person's own status line, under the prompt, is not touched.
import { isOn, ITEMS, rows, layout, SEP, effortOf, nextView, failures, suggestion, summary, contextRows, tokens, timeLeft, windowName, usedOf, limitsOf, shareText, level, costText, branchText, deliveryText } from './mods/format.mjs';

const PANE = 'zero-friction';
const DETAILS = 'zero-friction-details';
const PLUGINS = { plugin: 'engine', key: 'plugins' };
const SERVERS = { plugin: 'engine', key: 'servers' };
// The session's effort, known from its last request ('none' when it carried none): in $.state, because a switch reloads
// the module. An older Claude Code without $.state is left with what the settings say.
const EFFORT = { plugin: 'zero-friction', key: 'effort' };
const lastEffort = async ($) => { try { return (await $.state.get(EFFORT)).value ?? null; } catch { return null; } };
const setEffort = async ($, value) => { try { if (value !== await lastEffort($)) await $.state.set(EFFORT, value); } catch {} };

// What the node scripts answered, for this load of the module: a reload reads it again.
let options = {};
let facts = null; let commands = null; let measured = null; let isReading = false; let isAgain = false; let hasSuggested = false; let isPaneSeen = false; let ticking = null;
const shown = (key) => isOn(options, key);

async function script($, name, cwd) {
  const r = await $.process.run(['node', `${$.plugin.root}/scripts/mods/${name}.mjs`, '--json'], { cwd: cwd ?? await $.session.cwd(), timeoutMs: 10000 });
  return r.exitCode === 0 ? JSON.parse(r.stdout) : null;
}
// A read that fails keeps the last answer: the next turn reads again.
async function readFacts($) {
  if (isPaneSeen || shown('mods_flow') || shown('mods_branch') || shown('mods_model')) try { facts = (await script($, 'facts')) ?? facts; } catch {}
  // The window /context measures against, which auto-compaction can make smaller than the model's.
  // It holds for the model it was read with. Its estimate counts only when read with no reply to measure from.
  try { const { context } = await $.session.usage({ breakdown: 'summary' }); const b = context.breakdown; measured = { window: context.window, max: b?.rawMaxTokens, used: context.tokens === undefined ? b?.totalTokens : undefined }; } catch { measured = null; }
}
// The switch of the suggestions also stops this read of the prompt history.
async function readCommands($) { if (shown('mods_suggestions')) try { commands = (await script($, 'top-commands')) ?? commands ?? []; } catch { commands ??= []; } }

// Reading the engine's two values while drawing redraws the site when they change; an older Claude Code has neither.
async function failed($) {
  let plugins; let servers;
  try { plugins = (await $.state.get(PLUGINS)).value; servers = (await $.state.get(SERVERS)).value; } catch {}
  return failures(plugins, servers);
}

// The last reading of the plan limits, of any session: the person's own machine keeps it, in the plugin's storage.
const LIMITS = 'limits';
async function limits($, usage, now) {
  let saved; try { saved = await $.store.get(LIMITS); } catch {}
  return limitsOf(usage.rateLimits, saved, now);
}

async function suggest($) {
  if (hasSuggested || !shown('mods_suggestions')) return;
  hasSuggested = true;
  if (!commands) await readCommands($);
  const { value: seen, version } = await $.store.get('suggested', { isVersioned: true });
  const now = await $.clock.now();
  const s = suggestion({ options, commands, seen, now });
  if (!s) return;
  // Two sessions open at once: only the one whose write lands shows it.
  const { isSet } = await $.store.set('suggested', { at: now, commands: [...(seen?.commands ?? []), s.command] }, { ifVersion: version });
  if (isSet) $.ui.toast(s.text, { timeoutMs: 12000 });
}

async function read($) {
  try {
    do { isAgain = false; await Promise.all([readFacts($), isPaneSeen && !commands ? readCommands($) : null]); } while (isAgain);
  } finally { isReading = false; }
  $.ui.invalidate('ui.render');
  await suggest($);
}

// Started by events, never by a drawing: what a drawing starts is cut when its site draws again. A session with no
// surface (claude -p) runs no script.
async function refresh($) {
  if (!ITEMS.some((i) => shown(i.key)) && !isPaneSeen) return;
  if (!(await $.session.surfaces()).length) return;
  // Nothing draws the lines again in an idle session, and the time to the reset would stand still.
  if (shown('mods_usage')) ticking ??= $.clock.every(60000, () => $.ui.invalidate('ui.render'));
  if (isReading) { isAgain = true; return; }
  isReading = true;
  $.clock.after(0, () => read($).catch(() => {}));
}

function later($) { $.clock.after(1000, () => refresh($).catch(() => {})); }

const isRunning = (a) => a.status === 'running';

// The branch of an agent that works in a folder of its own (a worktree), for when its conversation is on screen. Read at
// its turns, by folder.
const branches = new Map();
async function readBranch($, agentId) {
  if (!shown('mods_branch') || !(await $.session.surfaces()).length) return;
  const cwd = (await $.agent.list()).find((a) => a.id === agentId)?.cwd;
  if (!cwd || cwd === await $.session.cwd()) return;
  const read = await script($, 'facts', cwd);
  if (read) branches.set(cwd, { branch: read.branch, worktree: read.worktree });
  $.ui.invalidate('ui.render');
}
const branchLater = ($, agentId) => { $.clock.after(0, () => readBranch($, agentId).catch(() => {})); };
// The facts to draw: with an agent of another folder on screen, its branch (none until read), never the session's.
async function factsFor($, agent) {
  if (!agent?.cwd || agent.cwd === await $.session.cwd()) return facts;
  return { ...facts, branch: undefined, worktree: undefined, ...branches.get(agent.cwd) };
}

async function openPane($, details) {
  isPaneSeen = true;
  const pane = details ? { id: DETAILS, title: 'Usage and context' } : { id: PANE, title: 'Settings' };
  const { isPlaced } = await $.ui.open({ ...pane, focus: true, closeOnEscape: true });
  if (isPlaced) await refresh($);
  return isPlaced;
}

// What a press on a part opens. The commands are Claude Code's own windows, so a fix or a choice is made there.
async function act($, action, viewed) {
  if (action === 'details') {
    if ((await $.ui.panes()).some((p) => p.id === DETAILS && p.isShown)) return $.ui.close({ id: DETAILS });
    return openPane($, true);
  }
  if (action === 'agent') return $.ui.view(nextView((await $.agent.list()).filter(isRunning), viewed));
  if (action === 'plugins') return $.command.run({ command: 'plugin', args: 'errors' });
  // The hook on these two is not run for a command of this plugin's own.
  return withEffort($, () => $.command.run({ command: action, args: '' }));
}

// /effort saves the level in the settings, and answers with no word of it; one picked for this session alone shows with the
// next request. Another model has a level of its own.
async function withEffort($, run) {
  const model = await $.session.model(); const before = effortOf(facts?.effort, model);
  const r = await run();
  await readFacts($);
  if (await $.session.model() !== model) await setEffort($, null);
  else if (effortOf(facts?.effort, model) !== before) await setEffort($, effortOf(facts?.effort, model));
  $.ui.invalidate('ui.render');
  return r;
}

async function toggle($, key) {
  const r = await $.config.set({ key: `${$.plugin.name}.${key}`, value: !shown(key) });
  if (r.deny) $.ui.toast(`Not changed: ${r.deny}`);
}
async function write($, name) {
  await $.ui.close({ id: PANE });
  await $.prompt.fill({ text: `/${name} ` });
}

/** @type {import('claude-code').Register} */
export const register = (on, given) => {
  options = given;
  const hasLine = ITEMS.some((i) => i.key !== 'mods_suggestions' && shown(i.key));

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'zf', description: 'Settings of the lines above the prompt; "/zf details" for limits, context and delivery', argumentHint: '[details]', immediate: true });
    isPaneSeen = (await $.ui.panes()).some((p) => p.id === PANE || p.id === DETAILS);
    await refresh($);
    return next(e);
  });

  on('session.attach', async ($, e, next) => { const r = await next(e); await refresh($); return r; });

  on('command.run', { command: 'zf' }, async ($, e) => {
    if (await openPane($, /^details?$/i.test(e.args.trim()))) return {};
    await Promise.all([readFacts($), readCommands($)]);
    const usage = await $.session.usage({ breakdown: 'summary' });
    return { text: summary({ usage, facts, failed: await failed($), commands, model: await $.session.model(), now: await $.clock.now() }), isTextDisplayOnly: true };
  });

  on('session.measure', async ($, e, next) => {
    if (shown('mods_usage') && e.rateLimits?.length) try { await $.store.set(LIMITS, e.rateLimits.map(({ kind, percentUsed, resetsAt }) => ({ kind, percentUsed, ...(resetsAt && { resetsAt }) }))); } catch {}
    $.ui.invalidate('ui.render');
    return next(e);
  });

  // After a compaction or /clear there is no measured figure until the next reply, and no event says when the old one
  // went: the estimate is read a second later.
  on('session.compact', async ($, e, next) => { const r = await next(e); later($); return r; }).catch(($, e, next) => next(e));
  on('session.end', { reason: 'clear' }, ($, e, next) => { later($); return next(e); });

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) await refresh($); else branchLater($, e.agentId);
    const r = await next(e);
    $.ui.invalidate('ui.render');
    return r;
  });

  if (hasLine) {
    // An agent that starts shows up on the line.
    on('turn.start', ($, e, next) => { if (e.agentId !== undefined) { $.ui.invalidate('ui.render'); branchLater($, e.agentId); } return next(e); });

    if (shown('mods_model')) {
      on('turn.step', async function* ($, e, next) {
        if (e.agentId === undefined) await setEffort($, e.effort ?? 'none');
        return yield* next(e);
      });
      on('command.run', { command: ['effort', 'model'] }, ($, e, next) => withEffort($, () => next(e))).catch(($, e, next) => next(e));
    }

    on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
      if (e.props.hasSurvey) return next(e);
      const viewed = e.props.view?.agentId;
      const [usage, broken, all, now] = await Promise.all([$.session.usage(), failed($), $.agent.list(), $.clock.now()]);
      // The desktop app shows these itself, around its prompt box.
      const here = e.surface === 'desktop' ? { ...options, mods_model: false, mods_branch: false } : options;
      const model = isOn(here, 'mods_model') ? await $.session.model() : undefined;
      const effort = model && ((await lastEffort($)) ?? effortOf(facts?.effort, model));
      const lines = layout(rows({ options: here, usage, limits: await limits($, usage, now), measured, facts: await factsFor($, all.find((a) => a.id === viewed)), failed: broken, model, effort, agents: all.filter(isRunning), viewed, now }), e.props.bodyColumns, e.props.maxRows);
      if (!lines.length) return next(e);
      const { Box, Text, Button } = $.ui.resolve(e);
      const cells = (p) => p.cells.map((c) => <Text color={c.color} dimColor={c.dim}>{c.text}</Text>);
      return (
        <Box flexDirection="column">
          {lines.map((line) => (
            <Box flexDirection="row">
              {line.flatMap((p, i) => [
                i > 0 && <Text dimColor>{SEP}</Text>,
                p.action ? <Button key={p.key} plain onPress={() => act($, p.action, viewed)}>{cells(p)}</Button> : <Text>{cells(p)}</Text>,
              ].filter(Boolean))}
            </Box>
          ))}
        </Box>
      );
    });
  }

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e);
    const items = ITEMS.map((i) => ({ key: i.key, label: i.label, on: shown(i.key) }));
    const top = (commands ?? []).map((c) => ({ name: c.name, count: c.count }));
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text bold>Show above the prompt</Text>
          {items.map((i, n) => <Button key={i.key} plain autoFocus={n === 0 ? true : undefined} onPress={() => toggle($, i.key)}>{`${i.on ? '✔' : ' '} ${i.label}`}</Button>)}
          {e.surface === 'terminal' && <Text dimColor>↑/↓ to navigate · enter to toggle · esc to close</Text>}
        </Box>
        {top.length > 0 && <Box flexDirection="column">
          <Text bold>Your most used commands, last 30 days</Text>
          {top.map((c) => <Button key={`run-${c.name}`} plain onPress={() => write($, c.name)}>{`/${c.name} (${c.count})`}</Button>)}
          <Text dimColor>A press writes the command in the prompt box. To go further, ask Claude: make a mod for one of them.</Text>
        </Box>}
      </Box>
    );
  });

  on('ui.render', { component: 'Pane', requestId: DETAILS }, async ($, e) => {
    const { Box, Text, Progress } = $.ui.resolve(e);
    const now = await $.clock.now();
    const usage = await $.session.usage({ breakdown: 'summary' });
    const broken = await failed($);
    const ctx = usage.context.breakdown;
    const Section = (title, list) => <Box flexDirection="column"><Text bold>{title}</Text>{list}</Box>;
    const plan = (await limits($, usage, now)).map((w) => {
      const left = timeLeft(w.resetsAt, now);
      return <Progress label={`Limit ${windowName(w.kind)}`} value={usedOf(w)} max={100} color={level(usedOf(w))} valueText={`${shareText(w)}${left ? `, resets in ${left}` : ''}`} />;
    });
    const state = [
      facts?.delivery && `Delivery ${deliveryText(facts.delivery)} ${facts.delivery.title}`.trim(),
      facts?.delivery?.next && `Next: ${facts.delivery.next}`,
      branchText(facts) && `Branch ${branchText(facts)}`,
      `Model ${await $.session.model()}`,
      usage.cost?.usd > 0 && `Session cost ${costText(usage.cost)}, an estimate at API prices, not a bill`,
    ].filter(Boolean);
    return (
      <Box flexDirection="column" gap={1}>
        {broken.length > 0 && Section('Failed to load', [...broken.map((n) => <Text color="error">{n}</Text>), <Text dimColor>/plugin errors says why.</Text>])}
        {Section('Plan limits', plan.length ? plan : <Text dimColor>They come with the first reply, on a subscription.</Text>)}
        {ctx && Section(`Context (estimate): ${tokens(ctx.totalTokens)} of ${tokens(ctx.maxTokens)}, ${ctx.percentage}%`, [<Progress label="In use" value={ctx.percentage} max={100} color={level(ctx.percentage)} valueText={`${ctx.percentage}%`} />, ...contextRows(ctx).map((c) => <Text dimColor>{c.name}: {tokens(c.tokens)}</Text>)])}
        {Section('This session', state.map((t) => <Text>{t}</Text>))}
      </Box>
    );
  });
};
