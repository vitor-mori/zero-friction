// The mods loaded by the engine's own host: claude plugin test . (npm run test:mods). The node suite does not run this.
import { expect, mock, test } from 'claude-code/testing'

const SITE = { plugin: 'zero-friction' } as const
const VIEW = { view: {}, scroll: { offset: 0, bodyRows: 40 } }
const BAND = { ...SITE, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 160, ...VIEW } } as const
const PANE = { ...SITE, component: 'Pane', requestId: 'zero-friction', props: { title: 'zero-friction', isFocused: false, bodyColumns: 80, placement: 'dock', ...VIEW } } as const
const DETAILS = { ...PANE, requestId: 'zero-friction-details' } as const

const usage = {
  startedAt: 0,
  context: { window: 200000, tokens: 126000, percent: 63, breakdown: { categories: [{ name: 'Messages', tokens: 90000, color: 'text', isDeferred: false, kind: 'used' }, { name: 'Free space', tokens: 74000, color: 'text', isDeferred: false, kind: 'free' }], totalTokens: 126000, maxTokens: 200000, rawMaxTokens: 200000, percentage: 63 } },
  rateLimits: [{ kind: 'five_hour', percentUsed: 42 }, { kind: 'seven_day', percentUsed: 91, resetsAt: '1970-01-02T01:00:00.000Z' }],
  cost: { usd: 1.5 },
}
const facts = { effort: { env: null, all: null, byModel: {} as Record<string, string> }, branch: 'feat/x', worktree: 'x', delivery: { id: 'DEV-1', title: 'Clear button', done: 2, total: 5, pendingDecisions: 1, next: 'answer D1', more: 0 } }

// Hooks here stand for the engine, beneath the plugin.
function engine(on: any, { commands = [] as { name: string; count: number }[], plugins = [] as object[], stored = {} as Record<string, unknown>, now = 0, isBeaten = false } = {}) {
  const seen = { scripts: [] as string[], toasts: [] as string[], filled: [] as string[], set: [] as object[], isBroken: false, writes: 0, surfaces: ['desktop'] as any, panes: [] as any, agents: [] as any, effort: undefined as any, ran: [] as any[], opened: [] as any[], viewed: [] as any[], usage: usage as any }
  const clock = mock.clock(on, { now });
  if (isBeaten) { on('store.get', () => ({ value: undefined, version: 1 })); on('store.set', () => { seen.writes++; return { value: { isSet: false, version: 2 } } as any }) } else mock.store(on, stored)
  on('session.usage', () => ({ value: seen.usage }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('command.register', (_: unknown, e: any) => ({ value: { command: e.name } }) as any)
  on('session.surfaces', () => ({ value: seen.surfaces }))
  on('ui.panes', () => ({ value: seen.panes }))
  on('session.model', () => ({ value: 'Opus' }))
  on('session.cwd', () => ({ value: '/p' }))
  on('agent.list', () => ({ value: seen.agents }))
  on('ui.view', (_: unknown, e: any) => { seen.viewed.push(e.agentId); return { value: {} } })
  on('ui.close', (_: unknown, e: any) => { seen.opened.push(`-${e.id}`); return { value: undefined } })
  on('command.run', { command: ['model', 'effort', 'plugin'] }, (_: unknown, e: any) => { seen.ran.push(`${e.command} ${e.args}`.trim()); return {} })
  on('state.get', (_: unknown, e: any) => ({ value: { value: e.key === 'effort' ? seen.effort : e.key === 'plugins' ? plugins : [], version: 1 } }))
  on('state.set', (_: unknown, e: any) => { seen.effort = e.value; return { value: { isSet: true, version: 2 } } as any })
  on('process.run', (_: unknown, e: any) => {
    const isFacts = e.argv[1].endsWith('/facts.mjs'); seen.scripts.push(isFacts ? 'facts' : 'top-commands')
    if ((e.cwd ?? e.init?.cwd ?? e.options?.cwd) === '/p/wt') return { value: { exitCode: 0, stdout: JSON.stringify({ ...facts, branch: 'block-1', worktree: 'block-1' }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    return { value: { exitCode: seen.isBroken ? 1 : 0, stdout: JSON.stringify(isFacts ? facts : commands), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.toast', (_: unknown, e: any) => { seen.toasts.push(e.text); return { value: undefined } })
  on('prompt.fill', (_: unknown, e: any) => { seen.filled.push(e.text); return { isFilled: true, text: e.text, cursor: 0 } })
  on('config.set', (_: unknown, e: any) => { seen.set.push({ key: e.key, value: e.value }); return { value: e.value } })
  return Object.assign(seen, { tick: () => clock.advance(1), wait: (ms: number) => clock.advance(ms) })
}
const START = { cwd: '/p', surface: 'desktop', isInteractive: true } as const
const words = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join('|')

for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
  test(`two lines draw above the prompt on ${surface}`, async ($, on) => {
    const { tick } = engine(on)
    await $.session.start(START)
    await tick()
    const ui = await $.ui.mount({ ...BAND, surface })
    const said = (await words(ui)).replace(/\|/g, '')
    for (const part of ['5h ████░░░░░░ 42%', '7d █████████░ 91% ↻ 1d 1h', 'Context ██████░░░░ 126k/200k 63%', 'Delivery DEV-1 2/5, 1 to decide']) expect(said).toContain(part)
    for (const part of ['feat/x (worktree x)', 'Model Opus', 'Effort']) expect(said.includes(part)).toBe(surface !== 'desktop')
    expect(said).not.toContain('$1.50')
    await ui.unmount()
  })
}

test('the own status line is not touched, and with no room for two rows there is one', async ($, on) => {
  engine(on)
  on('ui.render', ($: any, e: any) => { const { Text } = $.ui.resolve(e); return <Text>{e.props.text ?? 'none'}</Text> })
  await $.session.start(START)
  const own = await $.ui.mount({ ...SITE, component: 'StatusLine', surface: 'terminal', props: { text: 'my own line', isManaged: false, isWorking: false, maxRows: 5, columns: 120 } } as any)
  expect(await words(own)).toBe('my own line')
  await own.unmount()
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: { ...BAND.props, maxRows: 1 } } as any)
  const one = (await ui.findAll({ type: 'Box' })).length
  await ui.unmount()
  const two = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await two.findAll({ type: 'Box' })).length).toBe(one + 1)
  await two.unmount()
})

test('a press opens what the part talks about', async ($, on) => {
  const seen = engine(on, { plugins: [{ name: 'broken', scope: 'user', state: 'failed' }] })
  on('ui.open', (_: unknown, e: any) => { seen.opened.push(e.id); return { value: { isPlaced: true } } })
  await $.session.start(START)
  await seen.tick()
  seen.agents = [{ id: 'a1', status: 'running', description: 'Block 1' }, { id: 'a2', status: 'completed', description: 'Block 2' }]
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await words(ui)).toContain('Block 1')
  for (const key of ['mods_failed_plugins', 'mods_model', 'effort', 'mods_context', 'agents']) await ui.press({ key })
  expect(seen.ran).toEqual(['plugin errors', 'model', 'effort'])
  expect(seen.viewed).toEqual(['a1'])
  seen.panes = [{ id: 'zero-friction-details', isShown: true }]
  await ui.press({ key: 'five_hour' })
  expect(seen.opened).toEqual(['zero-friction-details', '-zero-friction-details'])
  await ui.unmount()
  const inAgent = await $.ui.mount({ ...BAND, surface: 'terminal', props: { ...BAND.props, view: { agentId: 'a1' } } } as any)
  await inAgent.press({ key: 'agents' })
  expect(seen.viewed).toEqual(['a1', undefined])
  await inAgent.unmount()
})

test('the effort is the one the settings hold, then the one the last request carried', async ($, on) => {
  const seen = engine(on)
  await $.session.start(START)
  await seen.tick()
  const draw = async () => { const ui = await $.ui.mount({ ...BAND, surface: 'terminal' }); const t = (await words(ui)).replace(/\|/g, ''); await ui.unmount(); return t }
  const run = (command: string) => $.command.run({ command, args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as any)
  expect(await draw()).toContain('Effort default')
  seen.effort = 'max'
  expect(await draw()).toContain('Effort max')
  await run('effort') // left without a choice
  expect(await draw()).toContain('Effort max')
  facts.effort.byModel.Opus = 'high'
  await run('effort')
  expect(await draw()).toContain('Effort high')
  seen.effort = 'low'
  await run('model') // left without a choice
  expect(await draw()).toContain('Effort low')
  seen.effort = 'none'
  expect(await draw()).not.toContain('Effort')
  delete facts.effort.byModel.Opus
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
  expect(await words(ui)).not.toContain('Context')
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
  expect(said).toContain('broken failed to load')
  expect(said).not.toContain('quiet')
  await ui.unmount()
})

test('after a model switch the context share follows the new window', async ($, on) => {
  const seen = engine(on)
  await $.session.start(START)
  const before = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await seen.tick()
  expect(await words(before)).toContain('126k/200k')
  await before.unmount()
  seen.usage = { ...usage, context: { window: 1000000, tokens: 300000, percent: 30, breakdown: { ...usage.context.breakdown, rawMaxTokens: 1000000 } } }
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await words(ui)).toContain('300k/1M')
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
  expect(await words(ui)).toContain('126k/200k')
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

test('the settings pane has the switches and the commands only', async ($, on) => {
  const seen = engine(on, { commands: [{ name: 'to-spec', count: 20 }] })
  seen.panes = [{ id: 'zero-friction' }]
  await $.session.start(START)
  await seen.tick()
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await words(ui)).not.toContain('Messages')
    await ui.press({ key: 'run-to-spec' })
    await ui.press({ key: 'mods_cost' })
    await ui.unmount()
  }
  expect(seen.filled[0]).toBe('/to-spec ')
  expect(seen.set[0]).toEqual({ key: 'zero-friction.mods_cost', value: true })
})

test('the details pane breaks the context down', async ($, on) => {
  const seen = engine(on)
  await $.session.start(START)
  await seen.tick()
  const ui = await $.ui.mount({ ...DETAILS, surface: 'desktop' })
  const said = await words(ui)
  expect(said).toContain('Messages: 90k')
  expect(said).not.toContain('Free space')
  expect(said).toContain('an estimate at API prices')
  await ui.unmount()
})

test('/zf leaves the chat alone when a pane opens, and answers in text when none can', async ($, on) => {
  engine(on)
  let isPlaced = true; let asked: any
  on('ui.open', (_: unknown, e: any) => (asked = e, { value: isPlaced ? { isPlaced } : { isPlaced, reason: 'no surface' } }))
  await $.session.start(START)
  const run = { command: 'zf', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as any
  expect((await $.command.run(run)).text).toBe(undefined)
  expect([asked.id, asked.focus, asked.closeOnEscape]).toEqual(['zero-friction', true, true])
  await $.command.run({ ...run, args: 'details' })
  expect(asked.id).toBe('zero-friction-details')
  isPlaced = false
  const r = await $.command.run(run)
  expect(r.text).toContain('Context: 126k of 200k')
  expect(r.isTextDisplayOnly).toBe(true)
})

test('without $.state the lines still draw, with the effort of the settings', async ($, on) => {
  const { tick } = engine(on)
  on('state.get', { key: 'effort' } as any, () => { throw new Error('not here') })
  await $.session.start(START)
  await tick()
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const said = (await words(ui)).replace(/\|/g, '')
  expect(said).toContain('Context')
  expect(said).toContain('Effort default')
  await ui.unmount()
})

test('the last reading of the limits stands in until a reply, and its time moves in an idle session', async ($, on) => {
  const stored = { limits: [{ kind: 'seven_day', percentUsed: 29, resetsAt: new Date(2 * 3600000).toISOString() }] } as Record<string, unknown>
  const seen = engine(on, { stored })
  on('session.measure', (_: unknown, e: any) => ({ changed: e.changed }) as any)
  const full = seen.usage
  seen.usage = { ...full, rateLimits: [] }
  await $.session.start(START)
  await seen.tick()
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const said = async () => (await words(ui)).replace(/\|/g, '')
  expect(await said()).toContain('~29% ↻ 2h 00m')
  await seen.wait(60000)
  expect(await said()).toContain('~29% ↻ 1h 59m')
  seen.usage = full
  await $.session.measure({ ...full, changed: ['rateLimits'] } as any)
  expect(await said()).toContain('91%')
  expect(await said()).not.toContain('~')
  await ui.unmount()
})

test('with an agent of another worktree on screen the branch is the agent\'s', async ($, on) => {
  const seen = engine(on)
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }) as any)
  await $.session.start(START)
  await seen.tick()
  seen.agents = [{ id: 'a1', status: 'running', cwd: '/p/wt' }, { id: 'a2', status: 'running', cwd: '/p' }]
  const draw = async (agentId?: string) => { const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: { ...BAND.props, ...(agentId && { view: { agentId } }) } } as any); const t = (await words(ui)).replace(/\|/g, ''); await ui.unmount(); return t }
  expect(await draw('a1')).not.toContain('Branch')
  await $.turn.start({ agentId: 'a1', turnId: 't1' } as any)
  await seen.tick()
  expect(await draw('a1')).toContain('Branch block-1 (worktree)')
  for (const id of ['a2', undefined]) expect(await draw(id)).toContain('Branch feat/x (worktree x)')
})
