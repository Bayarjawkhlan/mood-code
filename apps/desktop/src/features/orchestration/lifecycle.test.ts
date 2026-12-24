import { describe, expect, it } from 'vitest'
import { AUTO_CLOSE_MS, FAILURE_GRACE_MS } from './constants'
import { T0, aQuestion, aResult, aSub, aThread, link, waitingSub } from './fixtures'
import { autoCloseAt, liveChildren, nextSteps, orphanedNow, slotsTaken, withDescendants } from './lifecycle'

const NOW = T0 + 600_000

describe('nextSteps', () => {
  it('starts the oldest waiting sub-threads while the cap has room', () => {
    const threads = [
      aThread('p'),
      aSub('running', { turnStartedAt: T0 }),
      waitingSub('late', {}, T0 + 3),
      waitingSub('early', {}, T0 + 2),
      aSub('idle', { lastTurnStatus: 'done' })
    ]
    expect(nextSteps(threads, 2, NOW).start).toEqual(['early'])
    expect(nextSteps(threads, 3, NOW).start).toEqual(['early', 'late'])
    expect(nextSteps(threads, 1, NOW).start).toEqual([])
  })

  it('starts a phase once everything it depends on completed', () => {
    const phase = waitingSub('b', { dependsOn: ['a', 'c'] })
    const done = aSub('a', { lastTurnStatus: 'done' })
    const working = aSub('c', { turnStartedAt: T0 })
    expect(nextSteps([aThread('p'), done, working, phase], 6, NOW)).toMatchObject({ start: [], block: [] })
    const finished = aSub('c', { lastTurnStatus: 'done' })
    expect(nextSteps([aThread('p'), done, finished, phase], 6, NOW).start).toEqual(['b'])
  })

  it('blocks a phase when one failed or was deleted', () => {
    const phase = waitingSub('b', { dependsOn: ['a'] })
    const stopped = aSub('a', { lastTurnStatus: 'stopped' })
    expect(nextSteps([aThread('p'), stopped, phase], 6, NOW)).toMatchObject({
      start: [],
      block: [{ id: 'b', blockedBy: { title: 'Thread a', reason: 'failed' } }]
    })
    expect(nextSteps([aThread('p'), phase], 6, NOW).block[0]?.blockedBy.reason).toBe('deleted')
  })

  it('looks again after a failure that may continue on another account', () => {
    const failed = aSub('a', { lastTurnStatus: 'failed', lastTurnEndedAt: NOW - 1000 })
    const steps = nextSteps([aThread('p'), failed, waitingSub('b', { dependsOn: ['a'] })], 6, NOW)
    expect(steps.block).toEqual([])
    expect(steps.recheckAt).toBe(NOW - 1000 + FAILURE_GRACE_MS)
  })

  it('never starts a sub-thread whose parent was deleted or archived', () => {
    const orphan = nextSteps([waitingSub('b')], 6, NOW)
    expect(orphan).toMatchObject({ start: [], cancel: ['b'] })
    const archived = nextSteps([aThread('p', { archivedAt: T0 }), waitingSub('b')], 6, NOW)
    expect(archived).toMatchObject({ start: [], cancel: ['b'] })
  })

  it('clears the mark when the user already sent it a prompt', () => {
    const sent = aSub('b', { parent: link({ waiting: true }), turnStartedAt: T0 })
    const unblocked = aSub('c', {
      parent: link({ blockedBy: { title: 'x', reason: 'failed' } }),
      turnStartedAt: T0
    })
    expect(nextSteps([aThread('p'), sent, unblocked], 6, NOW).clear).toEqual(['b', 'c'])
  })
})

it('counts running sub-threads and those that wait for a slot, not later phases', () => {
  const children = [aSub('a', { turnStartedAt: T0 }), waitingSub('b'), waitingSub('c', { dependsOn: ['a'] }), aSub('d')]
  expect(slotsTaken(children)).toBe(2)
})

describe('a parent that goes away', () => {
  const child = aSub('a', { turnStartedAt: T0 })
  const grandchild = aSub('b', { parent: link({ threadId: 'a' }), turnStartedAt: T0 })
  const quiet = aSub('c', { lastTurnStatus: 'done' })

  it('finds everything below a thread, and survives a loop', () => {
    expect(withDescendants([child, grandchild, quiet], 'a').map((thread) => thread.id)).toEqual(['a', 'b'])
    const loop = [aSub('x', { parent: link({ threadId: 'y' }) }), aSub('y', { parent: link({ threadId: 'x' }) })]
    expect(withDescendants(loop, 'x')).toHaveLength(2)
  })

  it('asks only about sub-threads that still work somewhere below', () => {
    const idleOverBusy = aSub('d', { lastTurnStatus: 'done' })
    const below = waitingSub('e', { threadId: 'd' })
    const threads = [aThread('p'), child, quiet, idleOverBusy, below]
    expect(liveChildren(threads, 'p').map((thread) => thread.id)).toEqual(['a', 'd'])
  })

  it('stops them when the parent is deleted or archived in any other way', () => {
    const before = [aThread('p'), child, quiet]
    expect(orphanedNow([child, quiet], before)).toEqual(['a'])
    expect(orphanedNow([aThread('p', { archivedAt: NOW }), child, quiet], before)).toEqual(['a'])
    expect(orphanedNow(before, before)).toEqual([])
  })

  it('leaves a turn the user starts later under an archived parent alone', () => {
    const archived = aThread('p', { archivedAt: T0 })
    expect(orphanedNow([archived, child], [archived, aSub('a')])).toEqual([])
  })
})

describe('autoCloseAt', () => {
  const FREE = { hasOpenRequest: false, heldAt: 0 }
  const sub = aSub('a', { lastTurnStatus: 'done', lastTurnEndedAt: T0 })
  const parent = aThread('p', { items: [aResult('a', { delivered: true, at: T0 + 10, deliveredAt: T0 + 50 })] })
  const closeAt = (patch: Partial<typeof sub> = {}, context = FREE, top = parent, others: Array<typeof sub> = []) => {
    const thread = { ...sub, ...patch }
    return autoCloseAt(thread, [top, thread, ...others], context)
  }

  it('counts two minutes from when the parent got the result', () => {
    expect(closeAt()).toBe(T0 + 50 + AUTO_CLOSE_MS)
  })

  it('starts again after it was open in front, or after a restart', () => {
    expect(closeAt({}, { hasOpenRequest: false, heldAt: T0 + 5000 })).toBe(T0 + 5000 + AUTO_CLOSE_MS)
  })

  it('waits until the result of the last turn reached the parent', () => {
    expect(closeAt({}, FREE, aThread('p', { items: [aResult('a', { at: T0 + 10 })] }))).toBeNull()
    expect(closeAt({}, FREE, aThread('p'))).toBeNull()
    expect(closeAt({ lastTurnEndedAt: T0 + 20 })).toBeNull()
  })

  it('never closes while something keeps it open', () => {
    expect(closeAt({ turnStartedAt: T0 })).toBeNull()
    expect(closeAt({ queue: [{ id: 'q', text: 'x', images: [], by: 'owner' }] })).toBeNull()
    expect(closeAt({}, { hasOpenRequest: true, heldAt: 0 })).toBeNull()
    expect(closeAt({ parent: link({ keepOpen: true }) })).toBeNull()
    expect(closeAt({ pinnedAt: T0 })).toBeNull()
    expect(closeAt({ settledAt: T0 })).toBeNull()
    expect(closeAt({}, FREE, { ...parent, items: [...parent.items, aQuestion('q', 'a')] })).toBeNull()
    const below = aSub('b', { parent: link({ threadId: 'a' }), turnStartedAt: T0 })
    expect(closeAt({}, FREE, parent, [below])).toBeNull()
  })

  it('never closes over a card or draft that waits for the user, or over running subagents', () => {
    const card = { id: 'h', kind: 'threadHandoff' as const, targetId: null, title: 'x', text: 'x', sentTo: null }
    expect(closeAt({ items: [{ ...card, status: 'asking' }] })).toBeNull()
    expect(closeAt({ items: [{ ...card, status: 'declined' }] })).not.toBeNull()
    expect(closeAt({ items: [{ id: 'd', kind: 'handoff', text: 'x', target: 'Codex', sendAt: null }] })).toBeNull()
    const helper = { id: 's', kind: 'subagent' as const, title: 's', description: 's', createdAt: T0, items: [] }
    expect(closeAt({ subThreads: [{ ...helper, status: 'running' }] })).toBeNull()
    expect(closeAt({ subThreads: [{ ...helper, status: 'done' }] })).not.toBeNull()
  })
})
