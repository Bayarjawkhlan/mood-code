import { describe, expect, it } from 'vitest'
import { lineEndingOf } from './line-endings'

describe('lineEndingOf', () => {
  it('keeps the ending a file already uses', () => {
    expect(lineEndingOf('one\r\ntwo\r\n')).toBe('\r\n')
    expect(lineEndingOf('one\ntwo\n')).toBe('\n')
  })

  it('goes with the majority in a mixed file and with LF in an empty one', () => {
    expect(lineEndingOf('one\r\ntwo\nthree\n')).toBe('\n')
    expect(lineEndingOf('one\r\ntwo\r\nthree\n')).toBe('\r\n')
    expect(lineEndingOf('')).toBe('\n')
  })
})
