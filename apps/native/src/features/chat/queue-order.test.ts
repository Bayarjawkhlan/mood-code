import { describe, expect, it } from 'vitest'

import { moveTarget } from './queue-order'

const queue = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

describe('moveTarget', () => {
  it('names the prompt to stand before, or null for the end', () => {
    expect(moveTarget(queue, 'c', -1)).toBe('b')
    expect(moveTarget(queue, 'a', 1)).toBe('c')
    expect(moveTarget(queue, 'b', 1)).toBeNull()
  })

  it('has no move past either end, or for a prompt that is gone', () => {
    expect(moveTarget(queue, 'a', -1)).toBeUndefined()
    expect(moveTarget(queue, 'c', 1)).toBeUndefined()
    expect(moveTarget(queue, 'x', 1)).toBeUndefined()
  })
})
