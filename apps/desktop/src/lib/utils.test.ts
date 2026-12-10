import { describe, expect, it } from 'vitest'
import { sliceWhole } from './utils'

describe('sliceWhole', () => {
  it('cuts plain text where it is told to', () => {
    expect(sliceWhole('hello world', 5)).toBe('hello')
    expect(sliceWhole('hello', 50)).toBe('hello')
  })

  it('never leaves half of an emoji behind', () => {
    expect(sliceWhole('ab😀cd', 3)).toBe('ab')
    expect(sliceWhole('ab😀cd', 4)).toBe('ab😀')
    expect(JSON.stringify(sliceWhole('ab😀cd', 3))).not.toContain('\\ud83d')
  })
})
