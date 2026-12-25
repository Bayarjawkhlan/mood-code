import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandOf } from '@mood-code/protocol'
import '@/lib/test-page'
import { useSimulators } from '@/features/simulators/store'
import { useWorkspace } from '@/features/workspace/store'
import type { ChatItem, Thread } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { SimDevice, SimulatorTools } from '@/lib/ipc'
import { handleSimulatorCommand } from './simulators'

const app = vi.hoisted(() => ({
  calls: [] as Array<string>,
  devices: [] as Array<unknown>,
  tools: {} as unknown,
  fails: false
}))

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<string>) => unknown> = {
    simulatorTools: () => app.tools,
    simulatorDevices: (platform) => {
      if (platform === 'android') throw new Error('/Users/me/Library/Android failed')
      return app.devices
    },
    simulatorOpen: (_platform, id) => {
      if (app.fails) throw new Error('Could not run /Users/me/sdk/emulator: exit 1')
      app.calls.push(`open ${id}`)
      return 'opened'
    },
    simulatorWaitBooted: (_platform, id) => app.calls.push(`wait ${id}`),
    simulatorShutdown: (_platform, id) => {
      if (app.fails) throw new Error('/usr/bin/xcrun did not finish within 60 seconds')
      return app.calls.push(`shutdown ${id}`)
    }
  }
  const ipc = new Proxy(actual.ipc, {
    get:
      (_target, name) =>
      (...args: Array<string>) =>
        Promise.resolve().then(() => known[String(name)]?.(...args))
  })
  return { ...actual, ipc }
})

const device = (id: string, name: string, patch: Partial<SimDevice> = {}): SimDevice => ({
  platform: 'ios',
  id,
  name,
  runtime: 'iOS 27.0',
  state: 'shutdown',
  kind: 'phone',
  takesInput: true,
  ...patch
})

const ready: SimulatorTools = {
  ios: { type: 'ready', xcode: '27.0', developerDir: '/Applications/Xcode.app/Contents/Developer' },
  android: { type: 'missing', install: 'brew install --cask android-studio' },
  homebrew: true
}

const run = (command: CommandOf<'listSimulators' | 'openSimulator' | 'shutDownSimulator'>) =>
  handleSimulatorCommand(command)

const tool = (output: string): ChatItem => ({
  id: output,
  kind: 'tool',
  toolId: null,
  name: 'mcp__mood-code__simulator_tap',
  detail: '{}',
  output,
  isError: false
})

const working = (id: string, items: Array<ChatItem>, turnStartedAt: number | null = 1) =>
  ({ id, agent: 'claude', projectId: null, turnStartedAt, items, archivedAt: null }) as unknown as Thread

beforeEach(() => {
  app.calls = []
  app.fails = false
  app.tools = ready
  app.devices = [device('A', 'iPhone 18'), device('B', 'iPhone 16e', { state: 'booted' })]
  useSimulators.setState({ busy: {} })
  useWorkspace.setState({ threads: [] })
})

describe('listSimulators', () => {
  it('names the agents whose running turn used a device', async () => {
    const used = 'Device: iPhone 16e (iOS 27.0)\nTapped @e1'
    const asked: ChatItem = { id: 'u', kind: 'user', text: 'go' } as ChatItem
    useWorkspace.setState({
      threads: [
        working('now', [asked, tool(used)]),
        working('before', [tool(used), asked]),
        working('ended', [asked, tool(used)], null)
      ]
    })
    const outcome = await run({ type: 'listSimulators' })
    if (outcome.status !== 'ok' || outcome.result.type !== 'listSimulators') throw new Error('not listed')
    const [first, second] = outcome.result.simulators
    expect(first).toEqual(device('A', 'iPhone 18'))
    expect(second?.usedBy).toEqual([{ threadId: 'now', name: expect.stringContaining('Claude') as string }])
  })

  it('says what is missing without a path or a command', async () => {
    const missing = { type: 'missing', reason: 'broken', detail: 'xcrun: error: /Library/Developer' } as const
    app.tools = { ...ready, ios: missing }
    const outcome = await run({ type: 'listSimulators' })
    if (outcome.status !== 'ok' || outcome.result.type !== 'listSimulators') throw new Error('not listed')
    expect(outcome.result.simulators).toEqual([])
    expect(outcome.result.notes?.map((note) => note.platform)).toEqual(['ios', 'android'])
    expect(JSON.stringify(outcome)).not.toMatch(/\/Library|brew/)

    app.tools = { ...ready, android: { type: 'ready', sdk: '/sdk', emulatorVersion: '1', adb: true, adbVersion: '1' } }
    const failed = await run({ type: 'listSimulators' })
    expect(failed).toMatchObject({ result: { notes: [{ platform: 'android' }] } })
    expect(JSON.stringify(failed)).not.toContain('/Users/me')
  })
})

describe('openSimulator and shutDownSimulator', () => {
  it('take only an id of the desktop’s own list', async () => {
    for (const deviceId of ['all', 'booted', '--help', 'A; rm -rf /', '']) {
      const refused = { status: 'error', error: { code: 'notFound' } }
      expect(await run({ type: 'openSimulator', deviceId })).toMatchObject(refused)
      expect(await run({ type: 'shutDownSimulator', deviceId })).toMatchObject(refused)
    }
    expect(app.calls).toEqual([])
  })

  it('answer once the device is there, and do nothing twice', async () => {
    expect(await run({ type: 'openSimulator', deviceId: 'A' })).toMatchObject({ status: 'ok' })
    expect(await run({ type: 'openSimulator', deviceId: 'B' })).toMatchObject({ status: 'ok' })
    expect(await run({ type: 'shutDownSimulator', deviceId: 'A' })).toMatchObject({ status: 'ok' })
    expect(await run({ type: 'shutDownSimulator', deviceId: 'B' })).toMatchObject({ status: 'ok' })
    expect(app.calls).toEqual(['open A', 'wait A', 'shutdown B'])
  })

  it('fail without the words of the tool', async () => {
    app.fails = true
    vi.spyOn(console, 'error').mockReturnValue()
    for (const command of [
      { type: 'openSimulator', deviceId: 'A' },
      { type: 'shutDownSimulator', deviceId: 'B' }
    ] as const) {
      const outcome = await run(command)
      expect(outcome).toMatchObject({ status: 'error', error: { code: 'internal' } })
      expect(JSON.stringify(outcome)).not.toMatch(/\/Users|xcrun|\/usr/)
    }
  })

  it('wait for what the desktop is doing with the device', async () => {
    useSimulators.getState().setBusy('ios:A', 'erasing')
    const outcome = await run({ type: 'openSimulator', deviceId: 'A' })
    expect(outcome).toMatchObject({ status: 'error', error: { code: 'invalidState' } })
    expect(app.calls).toEqual([])
  })
})
