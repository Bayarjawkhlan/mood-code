import { describe, expect, it } from 'vitest'
import { isStrayAnswer } from './approval-keys'
import { APPROVAL_KEYS_WAIT_MS } from './constants'

const press = (key: string, patch: Partial<Parameters<typeof isStrayAnswer>[0]> = {}) => ({
  key,
  repeat: false,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...patch
})

describe('isStrayAnswer', () => {
  it('ignores every key that would answer in the first second', () => {
    for (const key of ['Enter', ' ', '1', '2']) {
      expect(isStrayAnswer(press(key), false, APPROVAL_KEYS_WAIT_MS - 1)).toBe(true)
      expect(isStrayAnswer(press(key), false, APPROVAL_KEYS_WAIT_MS)).toBe(false)
    }
    // The panel's first paint can come before it knows when it appeared.
    expect(isStrayAnswer(press('Enter'), false, Number.NEGATIVE_INFINITY)).toBe(true)
  })

  it('ignores a key that is still held down, however long the panel is there', () => {
    expect(isStrayAnswer(press('Enter', { repeat: true }), false, 60_000)).toBe(true)
    expect(isStrayAnswer(press('1', { repeat: true }), false, 60_000)).toBe(true)
  })

  it('leaves moving and typing a reason alone', () => {
    expect(isStrayAnswer(press('ArrowDown'), false, 0)).toBe(false)
    expect(isStrayAnswer(press('Tab'), false, 0)).toBe(false)
    expect(isStrayAnswer(press(' ', { repeat: true }), true, 0)).toBe(false)
    expect(isStrayAnswer(press('1'), true, 0)).toBe(false)
    expect(isStrayAnswer(press('Enter', { shiftKey: true }), true, 0)).toBe(false)
    expect(isStrayAnswer(press('Enter'), true, 0)).toBe(true)
  })
})
