import { describe, expect, it } from 'vitest'
import { createComposingQueue } from './composing'

describe('createComposingQueue', () => {
  it('holds changes while a word is composed and applies them in order after it', () => {
    const applied: Array<number> = []
    const queue = createComposingQueue()
    queue.run(false, () => applied.push(1))
    queue.run(true, () => applied.push(2))
    queue.flush(true)
    expect(applied).toEqual([1])
    queue.run(false, () => applied.push(3))
    expect(applied).toEqual([1, 2, 3])
  })

  it('drops what waits when it is cleared', () => {
    const applied: Array<number> = []
    const queue = createComposingQueue()
    queue.run(true, () => applied.push(1))
    queue.clear()
    queue.flush(false)
    expect(applied).toEqual([])
  })
})
