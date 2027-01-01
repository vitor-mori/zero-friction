// The plugin's mods for Claude Code: a line with limits, context and state (under the prompt in the terminal, above it
// in the apps), the /zf pane with the details and the switches, and a rare suggestion from the commands run most.
// Claude Code alone loads this file, through hooks/mods.json named in .claude-plugin/plugin.json. Nothing here writes
// to the conversation, and the person's own status line is drawn first, as it is.
import { isOn, ITEMS, parts, fit, failures, rowsOf, suggestion, summary, contextRows, tokens, timeLeft, windowName, usedOf, level, costText, branchText, deliveryText } from './mods/format.mjs';

const PANE = 'zero-friction';
const PLUGINS = { plugin: 'engine', key: 'plugins' };
const SERVERS = { plugin: 'engine', key: 'servers' };

// What the node scripts answered, for this load of the module: a reload reads it again.
let options = {};
let facts = null; let commands = null; let measured = null; let isReading = false; let isAgain = false; let hasSuggested = false; let isPaneSeen = false;
const shown = (key) => isOn(options, key);

async function script($, name) {
  const r = await $.process.run(['node', `${$.plugin.root}/scripts/mods/${name}.mjs`, '--json'], { cwd: await $.session.cwd(), timeoutMs: 10000 });
  return r.exitCode === 0 ? JSON.parse(r.stdout) : null;
}
// A read that fails keeps the last answer: the next turn reads again.
async function readFacts($) {
  if (isPaneSeen || shown('mods_flow') || shown('mods_branch')) try { facts = (await script($, 'facts')) ?? facts; } catch {}
  // The window /context measures against, which auto-compaction can make smaller than the model's.
  // It holds for the model it was read with.
  try { const { context } = await $.session.usage({ breakdown: 'summary' }); measured = { window: context.window, tokens: context.breakdown?.rawMaxTokens }; } catch { measured = null; }
}
// The switch of the suggestions also stops this read of the prompt history.
async function readCommands($) { if (shown('mods_suggestions')) try { commands = (await script($, 'top-commands')) ?? commands ?? []; } catch { commands ??= []; } }

// Reading the engine's two values while drawing redraws the site when they change; an older Claude Code has neither.
async function failed($) {
  let plugins; let servers;
  try { plugins = (await $.state.get(PLUGINS)).value; servers = (await $.state.get(SERVERS)).value; } catch {}
  return failures(plugins, servers);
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
  if (isReading) { isAgain = true; return; }
  isReading = true;
  $.clock.after(0, () => read($).catch(() => {}));
}

async function line($, e, columns) {
  const usage = await $.session.usage();
  const list = fit(parts({ options, usage, measured, facts, failed: await failed($), model: shown('mods_model') ? await $.session.model() : '', now: await $.clock.now() }), columns);
  if (!list.length) return null;
  const { Box, Text } = $.ui.resolve(e);
  return (
    <Box flexDirection="row">
      {list.map((p, i) => <Text color={p.color} dimColor={!p.color} wrap="truncate-end">{i ? ' · ' : ''}{p.text}</Text>)}
    </Box>
  );
}

/** @type {import('claude-code').Register} */
export const register = (on, given) => {
  options = given;
  const hasLine = ITEMS.some((i) => i.key !== 'mods_suggestions' && shown(i.key));

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'zf', description: 'Limits, context, delivery and failed plugins in a pane, with a switch for each item', immediate: true });
    isPaneSeen = (await $.ui.panes()).some((p) => p.id === PANE);
    await refresh($);
    return next(e);
  });

  on('session.attach', async ($, e, next) => { const r = await next(e); await refresh($); return r; });

  on('command.run', { command: 'zf' }, async ($) => {
    isPaneSeen = true;
    const { isPlaced } = await $.ui.open({ id: PANE, title: 'zero-friction', focus: true, closeOnEscape: true });
    if (isPlaced) { await refresh($); return {}; }
    await Promise.all([readFacts($), readCommands($)]);
    const usage = await $.session.usage({ breakdown: 'summary' });
    return { text: summary({ usage, facts, failed: await failed($), commands, model: await $.session.model(), now: await $.clock.now() }), isTextDisplayOnly: true };
  });

  on('session.measure', ($, e, next) => { $.ui.invalidate('ui.render'); return next(e); });

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) { await refresh($); $.ui.invalidate('ui.render'); }
    return next(e);
  });

  if (hasLine) {
    on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
      const own = rowsOf(e.props.text);
      if (own + 1 > e.props.maxRows) return next(e);
      const row = await line($, e, e.props.columns);
      if (!row) return next(e);
      const { Box } = $.ui.resolve(e);
      return own ? <Box flexDirection="column">{await next(e)}{row}</Box> : row;
    });

    on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
      if (e.surface === 'terminal' || e.props.hasSurvey) return next(e);
      return (await line($, e, e.props.bodyColumns)) ?? next(e);
    });
  }

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Progress } = $.ui.resolve(e);
    const now = await $.clock.now();
    const usage = await $.session.usage({ breakdown: 'summary' });
    const broken = await failed($);
    const ctx = usage.context.breakdown;
    const Section = (title, rows) => <Box flexDirection="column"><Text bold>{title}</Text>{rows}</Box>;
    const limits = usage.rateLimits.map((w) => {
      const left = timeLeft(w.resetsAt, now);
      return <Progress label={`Limit ${windowName(w.kind)}`} value={usedOf(w)} max={100} color={level(usedOf(w))} valueText={`${usedOf(w)}%${left ? `, resets in ${left}` : ''}`} />;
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
        {broken.length > 0 && Section('Failed to load', [...broken.map((n) => <Text color="error">{n}</Text>), <Text dimColor>Ask Claude why, or run /reload-plugins after fixing it.</Text>])}
        {Section('Plan limits', limits.length ? limits : <Text dimColor>They come with the first reply, on a subscription.</Text>)}
        {ctx && Section(`Context (estimate): ${tokens(ctx.totalTokens)} of ${tokens(ctx.maxTokens)}, ${ctx.percentage}%`, contextRows(ctx).map((c) => <Text dimColor>{c.name}: {tokens(c.tokens)}</Text>))}
        {Section('This session', state.map((t) => <Text>{t}</Text>))}
        {/* Before the commands, which arrive later: a button added above would move the keyboard focus. */}
        {Section('Show on the line', [...ITEMS.map((i, n) => <Button key={i.key} hotkey={String(n + 1)} plain label={`${shown(i.key) ? 'on ' : 'off'}  ${i.label}`} onPress={async () => {
          const r = await $.config.set({ key: `${$.plugin.name}.${i.key}`, value: !shown(i.key) });
          if (r.deny) $.ui.toast(`Not changed: ${r.deny}`);
        }} />), e.surface === 'terminal' && <Text dimColor>Press the number, or Tab and Enter. Esc closes; ctrl+x tab comes back here.</Text>].filter(Boolean))}
        {commands?.length > 0 && Section('Your most used commands, last 30 days', [
          ...commands.map((c) => <Button key={`run-${c.name}`} label={`/${c.name} (${c.count})`} onPress={() => $.prompt.fill({ text: `/${c.name} ` })} />),
          <Text dimColor>A press writes the command in the prompt box. To go further, ask Claude: make a mod for one of them.</Text>,
        ])}
      </Box>
    );
  });
};
