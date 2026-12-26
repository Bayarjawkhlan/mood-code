import { beforeEach, describe, expect, it, vi } from 'vitest'

import { draftOf, keepDraft, onPlacedText, placeText, resetDrafts } from './drafts'

describe('placeText', () => {
  beforeEach(resetDrafts)

  it('puts the text above what was typed, and only once', () => {
    keepDraft('t', { text: 'and be quick', images: [] })
    placeText('t', 'Delete the branches.')
    placeText('t', 'Delete the branches.')
    expect(draftOf('t').text).toBe('Delete the branches.\n\nand be quick')
  })

  it('tells the message box that is open, until it closes', () => {
    const open = vi.fn()
    const other = vi.fn()
    const close = onPlacedText('t', open)
    onPlacedText('other', other)
    placeText('t', 'Hello')
    expect(open).toHaveBeenCalledWith({ text: 'Hello', images: [] })
    close()
    placeText('t', 'Again')
    expect(open).toHaveBeenCalledTimes(1)
    expect(other).not.toHaveBeenCalled()
  })
})
