import { describe, expect, it } from 'vitest'
import { splitsFit } from './fit'

describe('splitsFit', () => {
  it('always fits one split', () => {
    expect(splitsFit(1, 100)).toBe(true)
  })

  it('fits while every split keeps 320px', () => {
    expect(splitsFit(2, 640)).toBe(true)
    expect(splitsFit(3, 959)).toBe(false)
    expect(splitsFit(6, 1920)).toBe(true)
  })

  it('does not refuse before the card is measured', () => {
    expect(splitsFit(5, null)).toBe(true)
  })
})
