import { describe, expect, it } from 'vitest'
import { NO_PIN_ORDER, orderPins, parsePinOrder, parseWorktreePins } from './pins'

const pin = (key: string, pinnedAt: number) => ({ key, pinnedAt })

const keys = (...args: Parameters<typeof orderPins>) => orderPins(...args).map((item) => item.key)

const worktree = { base: 'main', branch: 'mood/a', path: '/w/a/app', root: '/w/a' }

describe('orderPins', () => {
  const pins = [pin('a', 1), pin('b', 2), pin('c', 3)]

  it('puts the newest pin first until they are ordered by hand', () => {
    expect(keys(pins, NO_PIN_ORDER)).toEqual(['c', 'b', 'a'])
  })

  it('keeps the order by hand and puts a later pin on top', () => {
    const order = { keys: ['a', 'gone', 'c', 'b'], at: 10 }
    expect(keys(pins, order)).toEqual(['a', 'c', 'b'])
    expect(keys([...pins, pin('new', 11), pin('newer', 12)], order)).toEqual(['newer', 'new', 'a', 'c', 'b'])
  })

  it('treats a pin that was taken off and set again as a new one', () => {
    expect(keys([pin('a', 1), pin('b', 20), pin('c', 3)], { keys: ['a', 'b', 'c'], at: 10 })).toEqual(['b', 'a', 'c'])
  })
})

describe('parseWorktreePins', () => {
  const projects = new Set(['p'])

  it('reads a worktree and a project folder once each', () => {
    const saved = [
      { projectId: 'p', worktree, pinnedAt: 5 },
      { projectId: 'p', worktree: null, pinnedAt: 'x' },
      { projectId: 'p', worktree, pinnedAt: 9 }
    ]
    expect(parseWorktreePins(saved, projects)).toEqual([
      { projectId: 'p', worktree, pinnedAt: 5 },
      { projectId: 'p', worktree: null, pinnedAt: 0 }
    ])
  })

  it('drops removed projects and what it cannot read', () => {
    const broken = [
      { projectId: 'gone', worktree, pinnedAt: 5 },
      { projectId: 'p', worktree: { ...worktree, path: 'w' }, pinnedAt: 5 },
      { projectId: 'p', pinnedAt: 5 },
      'p',
      null
    ]
    expect(parseWorktreePins(broken, projects)).toEqual([])
    expect(parseWorktreePins({ p: 1 }, projects)).toEqual([])
  })
})

describe('parsePinOrder', () => {
  const worktrees = [{ projectId: 'p', worktree, pinnedAt: 1 }]

  it('keeps what exists and what another computer may still bring', () => {
    const saved = [
      'thread:t',
      'thread:t',
      'thread:gone',
      'thread:env~t',
      'worktree:p//w/a/app',
      'worktree:p/',
      'note:n',
      4
    ]
    expect(parsePinOrder({ keys: saved, at: 7 }, new Set(['t']), worktrees)).toEqual({
      keys: ['thread:t', 'thread:env~t', 'worktree:p//w/a/app'],
      at: 7
    })
  })

  it('starts empty for a broken one', () => {
    for (const raw of [undefined, [], 'x', { keys: 'thread:t', at: null }])
      expect(parsePinOrder(raw, new Set(['t']), worktrees)).toEqual(NO_PIN_ORDER)
  })
})
