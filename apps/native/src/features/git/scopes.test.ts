import type { ChatItemView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { lastFinishedTurn, parseScope, scopeParams } from './scopes'

const prompt = (id: string, turn?: number): ChatItemView => ({
  kind: 'user',
  id,
  text: id,
  imageCount: 0,
  ...(turn !== undefined && { turnChanges: { turn, files: 0, added: 0, removed: 0 } })
})

describe('change scopes', () => {
  it('survives the trip through route params', () => {
    for (const scope of [{ type: 'turn', turn: 12 }, { type: 'thread' }, { type: 'uncommitted' }] as const)
      expect(parseScope(scopeParams(scope))).toEqual(scope)
  })

  it('falls back to uncommitted for a missing or broken scope', () => {
    expect(parseScope({})).toEqual({ type: 'uncommitted' })
    expect(parseScope({ scope: 'turn', turn: 'x' })).toEqual({ type: 'uncommitted' })
    expect(parseScope({ scope: 'turn' })).toEqual({ type: 'uncommitted' })
  })

  it('finds the last turn that is over by the desktop’s number', () => {
    expect(lastFinishedTurn([prompt('a', 7), prompt('b', 9), prompt('c')])).toBe(9)
    expect(lastFinishedTurn([prompt('a')])).toBeNull()
  })
})
