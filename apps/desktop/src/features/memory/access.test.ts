import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@/lib/test-page'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { hydrateMemory, memorySnapshot, useMemory } from './store'
import { watchMemory } from './utils'

const saved = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ipc', () => ({
  ipc: { memoryConfigure: () => Promise.resolve(), memorySetAccess: saved }
}))

const REALS: Record<string, string> = { '/link/teka': '/p/teka' }

const placesOf = ({ projects }: { projects: Array<{ path: string }> }) =>
  Promise.resolve(projects.map(({ path }) => ({ path, real: REALS[path] ?? path })))

const project = (id: string, patch: Partial<Project> = {}) =>
  ({ id, name: id.toUpperCase(), path: `/p/${id}`, lastUsedAt: null, ...patch }) as unknown as Project

const last = () => saved.mock.lastCall?.[0]

describe('what the memory servers are told about the projects', () => {
  let stop = () => {}
  const teka = project('teka', { lastUsedAt: 1 })
  const shop = project('shop', { lastUsedAt: 2 })

  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    saved.mockReset().mockImplementation(placesOf)
    useMemory.setState(useMemory.getInitialState())
    useWorkspace.setState({ projects: [teka, shop, project('far', { environmentId: 'mac-mini' })], threads: [] })
    stop = watchMemory()
  })

  afterEach(() => {
    stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('lists local projects at the start, the last used first', async () => {
    await vi.advanceTimersByTimeAsync(0)
    expect(last()).toEqual({
      enabled: true,
      projects: [
        { name: 'SHOP', path: '/p/shop', on: true, shared: true, archived: false },
        { name: 'TEKA', path: '/p/teka', on: true, shared: true, archived: false }
      ]
    })
  })

  it('says every change at once, and nothing when nothing changed', async () => {
    await vi.advanceTimersByTimeAsync(0)
    const { setProjectEnabled, setProjectShared, update, bumpRevision } = useMemory.getState()
    setProjectEnabled(shop.id, false)
    setProjectShared(teka.id, false)
    await vi.advanceTimersByTimeAsync(0)
    expect(last().projects).toMatchObject([
      { on: false, shared: true },
      { on: true, shared: false }
    ])
    update({ enabled: false })
    await vi.advanceTimersByTimeAsync(0)
    expect(last().enabled).toBe(false)
    useWorkspace.setState({ projects: [{ ...teka, archived: true }] })
    await vi.advanceTimersByTimeAsync(0)
    expect(last().projects).toMatchObject([{ name: 'TEKA', archived: true }])
    const calls = saved.mock.calls.length
    bumpRevision()
    await vi.advanceTimersByTimeAsync(0)
    expect(saved).toHaveBeenCalledTimes(calls)
  })

  it('sends the same list again after a save that failed', async () => {
    await vi.advanceTimersByTimeAsync(0)
    saved.mockRejectedValueOnce(new Error('full'))
    useMemory.getState().setProjectShared(teka.id, false)
    await vi.advanceTimersByTimeAsync(0)
    const failed = saved.mock.lastCall
    useMemory.getState().bumpRevision()
    await vi.advanceTimersByTimeAsync(0)
    expect(saved.mock.calls[2]).toEqual(failed)
  })

  it('keeps a closed project closed when it is added again another way', async () => {
    const again = project('again', { path: '/link/teka' })
    for (const [list, close] of [
      ['privateProjects', 'setProjectShared'],
      ['disabledProjects', 'setProjectEnabled']
    ] as const) {
      useWorkspace.setState({ projects: [teka, shop] })
      useMemory.getState()[close](teka.id, false)
      await vi.advanceTimersByTimeAsync(0)
      useWorkspace.setState({ projects: [shop] })
      await vi.advanceTimersByTimeAsync(0)
      const snapshot = memorySnapshot()
      useMemory.setState(useMemory.getInitialState())
      hydrateMemory(snapshot, [])
      await vi.advanceTimersByTimeAsync(0)

      const calls = saved.mock.calls.length
      useWorkspace.setState({ projects: [shop, again] })
      await vi.advanceTimersByTimeAsync(0)
      // The list of the very first save already closes it, before the page knows where the new path leads.
      const isPrivate = list === 'privateProjects'
      expect(saved.mock.calls[calls]?.[1]).toEqual({
        private: isPrivate ? ['/p/teka'] : [],
        off: isPrivate ? [] : ['/p/teka']
      })
      expect(useMemory.getState()[list]).toEqual(['teka', 'again'])

      useMemory.getState()[close](again.id, true)
      await vi.advanceTimersByTimeAsync(0)
      expect(useMemory.getState()[list]).toEqual([])
      expect(saved.mock.lastCall?.[1]).toEqual({ private: [], off: [] })
      useWorkspace.setState({ projects: [teka, shop] })
      await vi.advanceTimersByTimeAsync(0)
      expect(useMemory.getState()[list]).toEqual([])
    }
  })

  it('keeps the choice over a restart', () => {
    useMemory.getState().setProjectShared(teka.id, false)
    const snapshot = memorySnapshot()
    useMemory.setState(useMemory.getInitialState())
    hydrateMemory(snapshot, [])
    expect(useMemory.getState().privateProjects).toEqual(['teka'])
    useMemory.getState().setProjectShared(teka.id, true)
    expect(useMemory.getState().privateProjects).toEqual([])
  })
})
