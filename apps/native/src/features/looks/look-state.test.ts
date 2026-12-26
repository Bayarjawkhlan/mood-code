import { describe, expect, it } from 'vitest'

import { afterAnswer } from './look-state'

const shown = { look: { id: 'a' }, error: null, isChanged: false }

describe('afterAnswer', () => {
  it('shows the new question and says that something changed', () => {
    expect(afterAnswer(shown, { done: false, look: { id: 'b' } })).toEqual({
      look: { id: 'b' },
      error: null,
      isChanged: true
    })
  })

  it('never keeps the old question when nothing was done', () => {
    expect(afterAnswer(shown, { done: false, look: null }).look).toBeNull()
  })

  it('leaves the question as it was once it is done', () => {
    expect(afterAnswer(shown, { done: true })).toBe(shown)
  })
})
