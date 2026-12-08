import { msg } from '@lingui/core/macro'
import type { LimitWindowView, UsageView } from '@mood-code/protocol'

import type { Translate } from '@/locales/i18n'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const WINDOW_MS = { session: 5 * HOUR, weekly: 7 * DAY, weeklyModel: 7 * DAY } as const

// Within two points of an even pace counts as on pace, so the label does not flicker as the window moves.
const PACE_SLACK = 0.02

export type Measure = 'cost' | 'tokens'

export type Pace = 'under' | 'on' | 'over'

export function paceOf(window: LimitWindowView, now = Date.now()): Pace | null {
  if (window.kind === 'other' || window.resetsAt === null || window.resetsAt === undefined) return null
  const length = WINDOW_MS[window.kind]
  const elapsed = Math.min(Math.max(1 - (window.resetsAt - now) / length, 0), 1)
  if (window.usedFraction > elapsed + PACE_SLACK) return 'over'
  if (window.usedFraction < elapsed - PACE_SLACK) return 'under'
  return 'on'
}

export function countdown(t: Translate, at: number, now = Date.now()): string {
  const delta = Math.max(0, at - now)
  const minutes = Math.ceil(delta / MINUTE)
  if (minutes < 60) return t(msg`${minutes}m`)
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours < 24) return t(msg`${hours}h ${rest}m`)
  const days = Math.floor(hours / 24)
  const restHours = hours % 24
  return t(msg`${days}d ${restHours}h`)
}

export function valueOf(amount: { cost?: number | null; tokens: number }, measure: Measure): number {
  return measure === 'cost' ? (amount.cost ?? 0) : amount.tokens
}

// Bar heights from 0 to 1; a non-zero bar never drops below a sliver, so a small day still shows.
export function barHeights(usage: UsageView, measure: Measure): number[] {
  const values = usage.series.map((point) => valueOf(point, measure))
  const max = Math.max(0, ...values)
  if (max === 0) return values.map(() => 0)
  return values.map((value) => (value > 0 ? Math.max(value / max, 0.01) : 0))
}

export function shareOf(part: number, whole: number): number {
  return whole > 0 ? Math.min(Math.max(part / whole, 0), 1) : 0
}
