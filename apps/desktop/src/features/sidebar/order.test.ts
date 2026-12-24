import { describe, expect, it } from 'vitest'
import type { Project, Thread } from '@/features/workspace/types'
import { DEFAULT_RAIL_ORDER, neighbourOf, orderProjects, orderThreads, placeBeside } from './order'
import type { RailOrder } from './order'

const project = (id: string, extra: Partial<Project> = {}) => ({ id, name: id, pinned: false, ...extra }) as Project

const thread = (id: string, extra: Partial<Thread> = {}) =>
  ({ id, createdAt: 0, updatedAt: 0, lastTurnEndedAt: null, turnStartedAt: null, ...extra }) as Thread

const order = (patch: Partial<RailOrder>): RailOrder => ({ ...DEFAULT_RAIL_ORDER, ...patch })

const ids = (list: ReadonlyArray<{ id: string }>) => list.map((item) => item.id).join(' ')

describe('project order', () => {
  const projects = [
    project('remote', { environmentId: 'mini' }),
    project('zebra'),
    project('apple'),
    project('pinned', { pinned: true }),
    project('mango')
  ]
  const usedAt = (item: Project) => ({ apple: 5, remote: 9, mango: 1 })[item.id as string] ?? 0
  const by = (patch: Partial<RailOrder>) => ids(orderProjects(projects, order(patch), usedAt))

  it('is as added at first, with pinned ones on top and other computers last', () => {
    expect(by({})).toBe('pinned zebra apple mango remote')
  })

  it('sorts by name and by last use, pinned first', () => {
    expect(by({ projects: 'name' })).toBe('pinned apple mango remote zebra')
    expect(by({ projects: 'recent' })).toBe('pinned remote apple mango zebra')
  })

  it('follows the owner’s own order and puts new projects last', () => {
    expect(by({ projects: 'hand', projectsByHand: ['mango', 'gone', 'remote', 'pinned'] })).toBe(
      'pinned mango remote zebra apple'
    )
  })

  it('places a project beside another', () => {
    expect(placeBeside(['a', 'b', 'c'], 'a', 'c', 'before')).toEqual(['b', 'a', 'c'])
    expect(placeBeside(['a', 'b', 'c'], 'c', 'a', 'after')).toEqual(['a', 'c', 'b'])
  })

  it('stops a step at the end and between pinned and other projects', () => {
    const shown = orderProjects(projects, DEFAULT_RAIL_ORDER, usedAt)
    expect(neighbourOf(shown, 'zebra', -1)).toBeNull()
    expect(neighbourOf(shown, 'zebra', 1)?.id).toBe('apple')
    expect(neighbourOf(shown, 'remote', 1)).toBeNull()
    expect(neighbourOf(shown, 'unknown', 1)).toBeNull()
  })
})

describe('thread order', () => {
  const threads = [
    thread('old', { createdAt: 1, updatedAt: 9 }),
    thread('working', { createdAt: 2, updatedAt: 1, turnStartedAt: 5 }),
    thread('parent', { createdAt: 3, updatedAt: 2 }),
    thread('child', { createdAt: 4, updatedAt: 1, parent: { threadId: 'parent' } as Thread['parent'] })
  ]
  const by = (patch: Partial<RailOrder>) => ids(orderThreads(threads, order(patch)))

  it('sorts by last activity or by creation', () => {
    expect(by({})).toBe('old working parent child')
    expect(by({ threads: 'created' })).toBe('child parent working old')
  })

  it('puts waiting threads first, a parent with its waiting sub-thread, then working ones', () => {
    expect(by({ threads: 'needsYou', waiting: new Set(['child']) })).toBe('parent child working old')
  })

  it('survives threads that name each other as parent', () => {
    const loop = [
      thread('a', { parent: { threadId: 'b' } as Thread['parent'] }),
      thread('b', { parent: { threadId: 'a' } as Thread['parent'] })
    ]
    expect(orderThreads(loop, order({ threads: 'needsYou' }))).toHaveLength(2)
  })
})
