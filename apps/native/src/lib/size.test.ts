import { describe, expect, it } from 'vitest'

import { formatSize } from '@/lib/size'

describe('formatSize', () => {
  it('picks the unit that keeps the number short', () => {
    expect(formatSize(0, 'en')).toBe('0 B')
    expect(formatSize(1023, 'en')).toBe('1,023 B')
    expect(formatSize(1536, 'en')).toBe('1.5 KB')
    expect(formatSize(312 * 1024 * 1024, 'en')).toBe('312 MB')
    expect(formatSize(2.25 * 1024 ** 3, 'en')).toBe('2.3 GB')
  })

  it('writes the number as the language does', () => {
    expect(formatSize(1536, 'de')).toBe('1,5 KB')
  })
})
