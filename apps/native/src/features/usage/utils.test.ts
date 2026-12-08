import type { MessageDescriptor } from '@lingui/core'
import type { LimitWindowView, UsageView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { barHeights, countdown, paceOf, shareOf } from './utils'

const HOUR = 3_600_000
const now = 1_765_152_000_000

const t = ((descriptor: MessageDescriptor) => {
  const values = (descriptor as MessageDescriptor & { values?: Record<string, unknown> }).values ?? {}
  return (descriptor.message ?? '').replace(/\{(\w+)\}/g, (_, name: string) => String(values[name]))
}) as never

const window = (patch: Partial<LimitWindowView>): LimitWindowView => ({
  kind: 'session',
  label: null,
  usedFraction: 0.5,
  resetsAt: now + 2.5 * HOUR,
  ...patch
})

describe('paceOf', () => {
  it('compares the share used with the share of the window gone by', () => {
    expect(paceOf(window({ usedFraction: 0.5 }), now)).toBe('on')
    expect(paceOf(window({ usedFraction: 0.2 }), now)).toBe('under')
    expect(paceOf(window({ usedFraction: 0.9 }), now)).toBe('over')
  })

  it('has no pace without a reset time or a known window length', () => {
    expect(paceOf(window({ resetsAt: null }), now)).toBeNull()
    expect(paceOf(window({ kind: 'other', label: 'Daily' }), now)).toBeNull()
  })

  it('uses a week for weekly windows', () => {
    expect(paceOf(window({ kind: 'weekly', usedFraction: 0.26, resetsAt: now + 15 * HOUR }), now)).toBe('under')
  })
})

describe('countdown', () => {
  it('reads minutes, hours and minutes, then days and hours', () => {
    expect(countdown(t, now + 54 * 60_000, now)).toBe('54m')
    expect(countdown(t, now + (15 * 60 + 14) * 60_000, now)).toBe('15h 14m')
    expect(countdown(t, now + 50 * HOUR, now)).toBe('2d 2h')
    expect(countdown(t, now - 1, now)).toBe('0m')
  })
})

describe('barHeights', () => {
  const usage = (values: (number | null)[]): UsageView => ({
    range: '7d',
    hourly: false,
    total: { cost: null, tokens: 0 },
    series: values.map((cost, index) => ({ start: index, cost, tokens: (cost ?? 0) * 10 })),
    providers: [],
    scannedAt: 0
  })

  it('scales to the tallest bar and keeps small bars visible', () => {
    expect(barHeights(usage([0, 1000, 500, 1, null]), 'cost')).toEqual([0, 1, 0.5, 0.01, 0])
    expect(barHeights(usage([0, 0]), 'tokens')).toEqual([0, 0])
  })
})

describe('shareOf', () => {
  it('stays between 0 and 1', () => {
    expect(shareOf(1, 4)).toBe(0.25)
    expect(shareOf(1, 0)).toBe(0)
    expect(shareOf(5, 4)).toBe(1)
  })
})
