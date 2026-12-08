import { describe, expect, it } from 'vitest'

import { readableTextOn } from './color'

describe('readableTextOn', () => {
  it('puts white on dark primaries', () => {
    expect(readableTextOn('#4B6AEA')).toBe('#FFFFFF')
    expect(readableTextOn('#000')).toBe('#FFFFFF')
  })

  it('puts near-black on light primaries', () => {
    expect(readableTextOn('#F5D90A')).toBe('#141417')
    expect(readableTextOn('#FFFFFF')).toBe('#141417')
  })
})
