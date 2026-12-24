import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@/lib/test-page'
import { useBots } from '@/features/bots/store'
import { useProviders } from '@/features/models/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import type { Bot } from '@/lib/ipc'
import { CURATOR_IDLE_MS, CURATOR_POLL_MS } from './constants'
import { hydrateMemory, memorySnapshot, useMemory } from './store'
import { watchMemory, writeSoul } from './utils'

const calls = vi.hoisted(() => ({ curate: vi.fn(), draft: vi.fn() }))

vi.mock('@/lib/ipc', () => ({
  ipc: {
    memoryConfigure: () => Promise.resolve(),
    memorySetAccess: () => Promise.resolve([]),
    memoryCurate: calls.curate,
    memoryDraftSoul: calls.draft
  }
}))

const NOW = 1_800_000_000_000

const project = (patch: Partial<Project> = {}) =>
  ({ id: 'p1', name: 'Teka', path: '/p/teka', ...patch }) as unknown as Project

const thread = (patch: Partial<Thread> = {}) =>
  ({
    id: 't1',
    projectId: 'p1',
    items: [{ id: 'i1', kind: 'user', text: 'Build it' }],
    queue: [],
    turnStartedAt: null,
    lastTurnEndedAt: NOW,
    settledAt: null,
    choice: null,
    ...patch
  }) as unknown as Thread

const added = {
  kind: 'added',
  label: 'A shop.',
  path: 'teka/SOUL',
  undo: { path: 'teka/SOUL', previous: null, index: 'teka/index.md', lineBefore: null, lineAfter: null }
}

describe('what the curator is asked after a thread', () => {
  let stop = () => {}

  const run = async (threads: Array<Thread>, projects = [project()]) => {
    useWorkspace.setState({ projects, threads })
    stop = watchMemory()
    await vi.advanceTimersByTimeAsync(CURATOR_IDLE_MS + CURATOR_POLL_MS * 5)
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    useMemory.setState(useMemory.getInitialState())
    useProviders.setState({ defaultInstance: () => ({ id: 'claude', kind: 'claude', configDir: null }) as never })
    calls.curate.mockReset().mockResolvedValue([])
    calls.draft.mockReset().mockResolvedValue(added)
  })

  afterEach(() => {
    stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('is asked for once, after the first finished thread, and shows in that thread', async () => {
    await run([thread(), thread({ id: 't2', lastTurnEndedAt: NOW + 1 })])
    expect(calls.draft).toHaveBeenCalledTimes(1)
    expect(calls.draft.mock.calls[0]?.[0]).toMatchObject({ threadId: 't1', isFirst: true, project: { name: 'Teka' } })
    expect(useWorkspace.getState().threads[0]?.items.at(-1)).toMatchObject({ kind: 'memory', change: added })
    expect(calls.curate).toHaveBeenCalledTimes(2)
  })

  it('does not come back for a project that had one, also after a restart', async () => {
    useMemory.getState().markSoulDrafted(project().id)
    const saved = memorySnapshot()
    useMemory.setState(useMemory.getInitialState())
    hydrateMemory(saved, [])
    await run([thread()])
    expect(calls.curate).toHaveBeenCalledTimes(1)
    expect(calls.draft).not.toHaveBeenCalled()
  })

  it('is not asked for again after it failed, except by hand', async () => {
    calls.draft.mockRejectedValue(new Error('no'))
    await run([thread(), thread({ id: 't2', lastTurnEndedAt: NOW + 1 })])
    expect(calls.draft).toHaveBeenCalledTimes(1)
    expect(memorySnapshot().soulsDrafted).toEqual(['p1'])
    expect(useMemory.getState().draftingSouls).toEqual([])
    await writeSoul(project(), true)
    expect(calls.draft).toHaveBeenCalledTimes(2)
  })

  it('waits for an account that can write it', async () => {
    useProviders.setState({ defaultInstance: () => null as never })
    await run([thread()])
    expect(calls.draft).not.toHaveBeenCalled()
    expect(memorySnapshot().soulsDrafted).toEqual([])
  })

  it('waits while a thread still works', async () => {
    await run([thread({ turnStartedAt: NOW })])
    expect(calls.draft).not.toHaveBeenCalled()
  })

  it('leaves projects alone that are remote or have memory off, by a button too', async () => {
    const remote = project({ environmentId: 'mac-mini' })
    await run([thread({ environmentId: 'mac-mini' })], [remote])
    await writeSoul(remote, true)
    for (const [request] of calls.curate.mock.calls) expect(request).toMatchObject({ folder: null })
    stop()

    useMemory.getState().setProjectEnabled(project().id, false)
    await run([thread({ id: 't3', lastTurnEndedAt: Date.now() })])
    await writeSoul(project(), true)
    stop()

    useMemory.setState({ disabledProjects: [], enabled: false })
    await run([thread({ id: 't4', lastTurnEndedAt: Date.now() })])
    await writeSoul(project(), true)
    expect(calls.draft).not.toHaveBeenCalled()
  })

  it('reads no thread whose project was removed, as its notes would go to every project', async () => {
    await run([thread({ projectId: 'gone' as Thread['projectId'] })])
    expect(calls.curate).not.toHaveBeenCalled()
  })

  it('names the projects of a bot, so a private one keeps what the bot learned there', async () => {
    useBots.setState({ bots: [{ id: 'b', projects: [{ id: 'p1' }] } as unknown as Bot] })
    const items = [{ id: 'i1', kind: 'user', text: 'Build it', by: 'owner' }] as Thread['items']
    await run([thread({ projectId: null, bot: { botId: 'b', role: 'chat' } as Thread['bot'], items })])
    expect(calls.curate.mock.calls[0]?.[0]).toMatchObject({ project: null, worksIn: ['/p/teka'] })
    useBots.setState({ bots: [] })
  })

  it('tells the curator where the thread worked', async () => {
    await run([thread({ worktree: { path: '/w/teka-1' } as Thread['worktree'] })])
    expect(calls.curate.mock.calls[0]?.[0]).toMatchObject({ folder: '/w/teka-1' })
  })
})
