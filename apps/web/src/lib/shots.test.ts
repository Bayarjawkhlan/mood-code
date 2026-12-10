import { describe, expect, it } from 'vitest'
import { SHOTS, shotFiles, shotSizes, srcSet } from '@/lib/shots'
import type { ShotId } from '@/lib/shots'

describe('srcSet', () => {
  it('lists the 1x and 2x files with their widths and version', () => {
    expect(srcSet('hero', { width: 1216, height: 780, v: 'abc12345' }, 'avif')).toBe(
      '/shots/hero-1x.avif?v=abc12345 1216w, /shots/hero-2x.avif?v=abc12345 2432w'
    )
  })
})

describe('shotSizes', () => {
  it('caps the slot at its display width', () => {
    expect(shotSizes(920)).toBe('(min-width: 1000px) 920px, calc(100vw - 40px)')
  })
})

describe('shot list', () => {
  it('gives every shot alt text and a display width', () => {
    for (const shot of Object.values(SHOTS)) {
      expect(shot.alt.length).toBeGreaterThan(20)
      expect(shot.display).toBeGreaterThan(0)
    }
  })

  it('has encoded files for every shot', () => {
    for (const id of Object.keys(SHOTS) as Array<ShotId>) {
      expect(() => shotFiles(id)).not.toThrow()
    }
  })

  it('has the hero, the eight tabs, the phone section and /mobile', () => {
    const ids = Object.keys(SHOTS)
    for (const id of [
      'hero',
      'tab-threads',
      'tab-editor',
      'tab-git',
      'tab-usage',
      'tab-phone',
      'tab-environments',
      'tab-inbox',
      'tab-schedules',
      'phone-section',
      'mobile-hero'
    ]) {
      expect(ids).toContain(id)
    }
  })
})
