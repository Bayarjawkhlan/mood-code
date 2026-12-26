import { msg } from '@lingui/core/macro'

import type { Translate } from '@/locales/i18n'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export function relativeTime(t: Translate, at: number, now = Date.now()): string {
  const delta = Math.max(0, now - at)
  if (delta < MINUTE) return t(msg`now`)
  if (delta < HOUR) return minutes(t, Math.floor(delta / MINUTE))
  if (delta < DAY) return hours(t, Math.floor(delta / HOUR))
  if (delta < 7 * DAY) return days(t, Math.floor(delta / DAY))
  if (delta < 365 * DAY) {
    const count = Math.floor(delta / (7 * DAY))
    return t(msg`${count}w`)
  }
  const count = Math.floor(delta / (365 * DAY))
  return t(msg`${count}y`)
}

export function timeAgo(t: Translate, at: number, now = Date.now()): string {
  if (now - at < MINUTE) return t(msg`just now`)
  const relative = relativeTime(t, at, now)
  return t(msg`${relative} ago`)
}

export function untilTime(t: Translate, at: number, now = Date.now()): string {
  const delta = at - now
  if (delta <= 0) return t(msg`now`)
  if (delta < HOUR) return minutes(t, Math.ceil(delta / MINUTE))
  if (delta < DAY) return hours(t, Math.round(delta / HOUR))
  return days(t, Math.round(delta / DAY))
}

export function elapsed(t: Translate, since: number, now = Date.now()): string {
  return duration(t, now - since)
}

export function duration(t: Translate, ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  if (total < 60) return t(msg`${total}s`)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes < 60) return t(msg`${minutes}m ${seconds}s`)
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return t(msg`${hours}h ${rest}m`)
}

// For work that is over or goes on for long, where seconds say nothing.
export function roundDuration(t: Translate, ms: number): string {
  if (ms < MINUTE) return duration(t, ms)
  const total = Math.floor(ms / MINUTE)
  const whole = Math.floor(total / 60)
  if (whole === 0) return minutes(t, total)
  return total % 60 === 0 ? hours(t, whole) : duration(t, ms)
}

function minutes(t: Translate, count: number) {
  return t(msg`${count}m`)
}

function hours(t: Translate, count: number) {
  return t(msg`${count}h`)
}

function days(t: Translate, count: number) {
  return t(msg`${count}d`)
}
