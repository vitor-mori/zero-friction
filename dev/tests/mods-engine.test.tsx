// The mods loaded by the engine's own host: claude plugin test . (npm run test:mods). The node suite does not run this.
import { expect, mock, test } from 'claude-code/testing'

const SITE = { plugin: 'zero-friction' } as const
const VIEW = { view: {}, scroll: { offset: 0, bodyRows: 40 } }
const BAND = { ...SITE, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100, ...VIEW } } as const
const STATUS = { ...SITE, component: 'StatusLine', surface: 'terminal' } as const
const statusProps = { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 120 }
const PANE = { ...SITE, component: 'Pane', requestId: 'zero-friction', props: { title: 'zero-friction', isFocused: false, bodyColumns: 80, placement: 'dock', ...VIEW } } as const

const usage = {
  startedAt: 0,
  context: { window: 200000, tokens: 126000, percent: 63, breakdown: { categories: [{ name: 'Messages', tokens: 90000, color: 'text', isDeferred: false, kind: 'used' }, { name: 'Free space', tokens: 74000, color: 'text', isDeferred: false, kind: 'free' }], totalTokens: 126000, maxTokens: 200000, rawMaxTokens: 200000, percentage: 63 } },
  rateLimits: [{ kind: 'five_hour', percentUsed: 42 }, { kind: 'seven_day', percentUsed: 91, resetsAt: '1970-01-02T01:00:00.000Z' }],
  cost: { usd: 1.5 },
}
const facts = { branch: 'feat/x', worktree: 'x', delivery: { id: 'DEV-1', title: 'Clear button', done: 2, total: 5, pendingDecisions: 1, next: 'answer D1', more: 0 } }

// Hooks here stand for the engine, beneath the plugin.
function engine(on: any, { commands = [] as { name: string; count: number }[], plugins = [] as object[], stored = {} as Record<string, unknown>, now = 0, isBeaten = false } = {}) {
  const seen = { scripts: [] as string[], toasts: [] as string[], filled: [] as string[], set: [] as object[], isBroken: false, writes: 0, surfaces: ['desktop'] as any, panes: [] as any, usage: usage as any }
  const clock = mock.clock(on, { now });
  if (isBeaten) { on('store.get', () => ({ value: undefined, version: 1 })); on('store.set', () => { seen.writes++; return { value: { isSet: false, version: 2 } } as any }) } else mock.store(on, stored)
  on('session.usage', () => ({ value: seen.usage }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('command.register', (_: unknown, e: any) => ({ value: { command: e.name } }) as any)
  on('session.surfaces', () => ({ value: seen.surfaces }))
  on('ui.panes', () => ({ value: seen.panes }))
  on('session.model', () => ({ value: 'Opus' }))
  on('session.cwd', () => ({ value: '/p' }))
  on('state.get', (_: unknown, e: any) => ({ value: { value: e.key === 'plugins' ? plugins : [], version: 1 } }))
  on('process.run', (_: unknown, e: any) => {
    const isFacts = e.argv[1].endsWith('/facts.mjs'); seen.scripts.push(isFacts ? 'facts' : 'top-commands')
    return { value: { exitCode: seen.isBroken ? 1 : 0, stdout: JSON.stringify(isFacts ? facts : commands), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.toast', (_: unknown, e: any) => { seen.toasts.push(e.text); return { value: undefined } })
  on('prompt.fill', (_: unknown, e: any) => { seen.filled.push(e.text); return { isFilled: true, text: e.text, cursor: 0 } })
  on('config.set', (_: unknown, e: any) => { seen.set.push({ key: e.key, value: e.value }); return { value: e.value } })
  return Object.assign(seen, { tick: () => clock.advance(1) })
}
const START = { cwd: '/p', surface: 'desktop', isInteractive: true } as const
const words = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join('|')

for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
  test(`the line draws above the prompt on ${surface}`, async ($, on) => {
    const { tick } = engine(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...BAND, surface })
    await tick()
    const said = await words(ui)
    for (const part of ['5h 42%', '7d 91%', 'ctx 63%', 'DEV-1 2/5, 1 to decide', 'feat/x (worktree x)']) expect(said).toContain(part)
    expect(said).not.toContain('$1.50')
    await ui.unmount()
  })
}

test('in the terminal the line goes under the prompt, after the own status line', async ($, on) => {
  engine(on)
  on('ui.render', ($: any, e: any) => { const { Text } = $.ui.resolve(e); return <Text>{e.props.text ?? 'none'}</Text> })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...STATUS, props: { ...statusProps, text: 'my own line' } })
  const said = await words(ui)
  expect(said.indexOf('my own line')).toBe(0)
  expect(said).toContain('ctx 63%')
  await ui.unmount()
  const full = await $.ui.mount({ ...STATUS, props: { ...statusProps, text: 'a\nb', maxRows: 2 } })
  expect(await words(full)).not.toContain('ctx')
  await full.unmount()
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await words(band)).not.toContain('ctx')
  await band.unmount()
})

test('a script that fails keeps the last answer', async ($, on) => {
  const seen = engine(on)
  on('turn.complete', () => ({ text: 'ok' }))
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await seen.tick()
  seen.isBroken = true
  await $.turn.complete({ turnId: 't', answer: 'ok' } as any)
  await seen.tick()
  expect(seen.scripts.filter((n) => n === 'facts').length).toBe(2)
  expect(await words(ui)).toContain('DEV-1')
  await ui.unmount()
})

const off = Object.fromEntries(['failed_plugins', 'usage', 'context', 'flow', 'branch', 'model', 'cost', 'suggestions'].map((k) => [`mods_${k}`, false]))
test('every item off draws nothing and runs no script', { options: off }, async ($, on) => {
  const seen = engine(on)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await words(ui)).not.toContain('ctx')
  expect(seen.scripts.length).toBe(0)
  await ui.unmount()
})

test('a drawing starts no script: what it starts is cut when the site draws again', async ($, on) => {
  const seen = engine(on)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await seen.tick()
  expect(seen.scripts.length).toBe(0)
  await ui.unmount()
})

test('a session that draws nowhere runs no script, until a surface attaches', async ($, on) => {
  const seen = engine(on)
  on('session.attach', (_: unknown, e: any) => ({ clientId: e.clientId }))
  seen.surfaces = []
  await $.session.start({ ...START, surface: null, isInteractive: false })
  await seen.tick()
  expect(seen.scripts.length).toBe(0)
  seen.surfaces = ['mobile']
  await $.session.attach({ surface: 'mobile', clientId: 'p' } as any)
  await seen.tick()
  expect(seen.scripts).toContain('facts')
})

test('a failed plugin is named, a disabled one is not', async ($, on) => {
  engine(on, { plugins: [{ name: 'broken', scope: 'user', state: 'failed' }, { name: 'quiet', scope: 'user', state: 'disabled' }] })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const said = await words(ui)
  expect(said).toContain('failed: broken')
  expect(said).not.toContain('quiet')
  await ui.unmount()
})

test('after a model switch the context share follows the new window', async ($, on) => {
  const seen = engine(on)
  await $.session.start(START)
  const before = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await seen.tick()
  expect(await words(before)).toContain('ctx 63%')
  await before.unmount()
  seen.usage = { ...usage, context: { window: 1000000, tokens: 300000, percent: 30, breakdown: { ...usage.context.breakdown, rawMaxTokens: 1000000 } } }
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await words(ui)).toContain('ctx 30%')
  await ui.unmount()
})

const only = (key: string) => ({ ...off, [key]: true })
test('the suggestions work with every other item off', { options: only('mods_suggestions') }, async ($, on) => {
  const seen = engine(on, { commands: [{ name: 'to-spec', count: 40 }] })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await seen.tick()
  expect(seen.toasts.length).toBe(1)
  expect(seen.scripts).toEqual(['top-commands'])
  await ui.unmount()
})

test('the context alone runs no script', { options: only('mods_context') }, async ($, on) => {
  const seen = engine(on)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await seen.tick()
  expect(await words(ui)).toContain('ctx 63%')
  expect(seen.scripts.length).toBe(0)
  await ui.unmount()
})

test('with the suggestions off the prompt history is not read, not even for the pane', { options: { mods_suggestions: false } }, async ($, on) => {
  const seen = engine(on, { commands: [{ name: 'to-spec', count: 40 }] })
  seen.panes = [{ id: 'zero-friction' }]
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await seen.tick()
  expect(seen.scripts).toEqual(['facts'])
  await ui.unmount()
})

const DAY = 86400000
test('what the store holds stops a second suggestion within a week', async ($, on) => {
  const seen = engine(on, { commands: [{ name: 'to-spec', count: 40 }], stored: { suggested: { at: 99 * DAY, commands: ['usage'] } }, now: 100 * DAY })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await seen.tick()
  expect(seen.scripts).toContain('top-commands')
  expect(seen.toasts.length).toBe(0)
  await ui.unmount()
})

test('a session whose write loses to another one shows nothing', async ($, on) => {
  const seen = engine(on, { commands: [{ name: 'to-spec', count: 40 }], isBeaten: true })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await seen.tick()
  expect(seen.writes).toBe(1)
  expect(seen.toasts.length).toBe(0)
  await ui.unmount()
})

test('a command run often is suggested once', async ($, on) => {
  const seen = engine(on, { commands: [{ name: 'usage', count: 40 }, { name: 'to-spec', count: 20 }] })
  on('turn.complete', () => ({ text: 'ok' }))
  await $.session.start(START)
  await seen.tick()
  await $.turn.complete({ turnId: 't', answer: 'ok' } as any)
  await seen.tick()
  expect(seen.toasts.length).toBe(1)
  expect(seen.toasts[0]).toContain('/usage ran 40 times')
})

test('the pane shows the details, writes a command in the box and switches an item', async ($, on) => {
  const seen = engine(on, { commands: [{ name: 'to-spec', count: 20 }] })
  await $.session.start(START)
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await seen.tick()
    const said = await words(ui)
    expect(said).toContain('Messages: 90k')
    expect(said).not.toContain('Free space')
    expect(said).toContain('an estimate at API prices')
    expect((await ui.findAll({ type: 'Button' })).map((b: any) => b.props.hotkey).filter(Boolean)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8'])
    expect(said.includes('Press the number')).toBe(surface === 'terminal')
    await ui.press({ key: 'run-to-spec' })
    await ui.press({ key: 'mods_cost' })
    await ui.unmount()
  }
  expect(seen.filled[0]).toBe('/to-spec ')
  expect(seen.set[0]).toEqual({ key: 'zero-friction.mods_cost', value: true })
})

test('/zf leaves the chat alone when a pane opens, and answers in text when none can', async ($, on) => {
  engine(on)
  let isPlaced = true; let asked: any
  on('ui.open', (_: unknown, e: any) => (asked = e, { value: isPlaced ? { isPlaced } : { isPlaced, reason: 'no surface' } }))
  await $.session.start(START)
  const run = { command: 'zf', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as any
  expect((await $.command.run(run)).text).toBe(undefined)
  expect([asked.focus, asked.closeOnEscape]).toEqual([true, true])
  isPlaced = false
  const r = await $.command.run(run)
  expect(r.text).toContain('Context: 126k of 200k')
  expect(r.isTextDisplayOnly).toBe(true)
})
