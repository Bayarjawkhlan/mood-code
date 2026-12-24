import { describe, expect, it } from 'vitest'
import type { RemoteProviders } from '@/features/environments/types'
import type { ChatItem, Thread } from '@/features/workspace/types'
import { diffDesktop, fitThread, itemsChange, parseChoice, parsePrompt } from './desktop-sync'
import type { DesktopInput } from './types'

const item = (id: string, text = id) => ({ id, kind: 'assistant', text }) as unknown as ChatItem

const thread = (id: string, items: Array<ChatItem>, title = id) =>
  ({ id, title, items, subThreads: [], projectId: null }) as unknown as Thread

const providers: RemoteProviders = { instances: [], statuses: [], models: {}, lastChoice: null }

const input = (threads: Array<Thread>, watched: Array<string> = []): DesktopInput => ({
  threads,
  projects: [],
  approvals: {},
  questions: {},
  providers,
  watched: new Set(watched)
})

describe('itemsChange', () => {
  it('sends appended and replaced items as upserts', () => {
    const a = item('a')
    const before = [a, item('b')]
    const after = [a, item('b', 'longer'), item('c')]
    expect(itemsChange(before, after)).toEqual({ items: after.slice(1), removed: [], reset: false })
  })

  it('sends a cut tail as removed ids and a rewrite as a reset', () => {
    const a = item('a')
    expect(itemsChange([a, item('b')], [a])).toEqual({ items: [], removed: ['b'], reset: false })
    expect(itemsChange([a, item('b')], [a, item('x')])).toEqual({ items: [], removed: [], reset: true })
  })

  it('finds nothing when the list did not change', () => {
    const list = [item('a')]
    expect(itemsChange(list, list)).toBeNull()
    expect(itemsChange(list, [...list])).toBeNull()
  })
})

describe('diffDesktop', () => {
  it('publishes nothing the first time, then a head change and items only for watched threads', () => {
    const one = thread('t1', [item('a')])
    const two = thread('t2', [item('z')])
    const first = diffDesktop(null, input([one, two], ['t1']))
    expect(first.events).toEqual([])

    const oneNext = { ...one, title: 'Renamed', items: [...one.items, item('b')] }
    const twoNext = { ...two, items: [...two.items, item('y')] }
    const second = diffDesktop(first.next, input([oneNext, twoNext], ['t1']))
    const types = second.events.map((event) => event.type)
    expect(types).toEqual(['desktopThreadChanged', 'desktopItems'])
    const changed = second.events[0]
    expect(changed?.type === 'desktopThreadChanged' && (changed.thread as Thread).items).toEqual([])
  })

  it('reports a thread that went away', () => {
    const first = diffDesktop(null, input([thread('t1', [])]))
    expect(diffDesktop(first.next, input([])).events).toEqual([{ type: 'desktopThreadRemoved', threadId: 't1' }])
  })
})

describe('fitThread', () => {
  it('drops the oldest items until the thread fits', () => {
    const big = thread('t', [item('a', 'x'.repeat(400)), item('b', 'y'.repeat(400)), item('c')])
    expect(fitThread(big, 1_000_000)).toEqual({ thread: big, omitted: 0 })
    const fitted = fitThread(big, 300)
    expect(fitted.omitted).toBe(2)
    expect(fitted.thread.items.map((entry) => entry.id)).toEqual(['c'])
  })
})

describe('parsePrompt and parseChoice', () => {
  it('accept well-formed values and refuse anything else', () => {
    expect(parsePrompt({ text: 'hi', images: [] })).toEqual({ text: 'hi', images: [], by: 'owner' })
    expect(parsePrompt({ text: 'hi' })).toBeNull()
    expect(parsePrompt({ text: 'hi', images: [{ name: 1 }] })).toBeNull()

    const choice = { instanceId: 'claude:default', model: null, effort: 'high', fast: false, ultracode: false }
    expect(parseChoice({ ...choice, access: 'autoEdits' })).toEqual({ ...choice, access: 'autoEdits' })
    expect(parseChoice({ ...choice, access: 'root' })).toBeNull()
    expect(parseChoice({ ...choice, model: 3, access: 'auto' })).toBeNull()
  })
})
