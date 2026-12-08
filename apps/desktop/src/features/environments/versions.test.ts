import { describe, expect, it } from 'vitest'
import { compareVersions } from './versions'

describe('compareVersions', () => {
  it('orders by each number, not as text', () => {
    expect(compareVersions('0.10.0', '0.9.3')).toBe(1)
    expect(compareVersions('0.3.9', '0.4.0')).toBe(-1)
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0)
    expect(compareVersions('v1.2', '1.2.0')).toBe(0)
  })

  it('puts a prerelease before its release', () => {
    expect(compareVersions('0.4.0-beta.1', '0.4.0')).toBe(-1)
    expect(compareVersions('0.4.0', '0.4.0-beta.1')).toBe(1)
    expect(compareVersions('0.4.0-beta.2', '0.4.0-beta.10')).toBe(-1)
  })
})
