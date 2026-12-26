import { msg } from '@lingui/core/macro'

import { type Translate, i18n } from '@/locales/i18n'

const DAY = 24 * 60 * 60_000

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()

export function whenText(t: Translate, at: number, now = Date.now()) {
  const time = new Intl.DateTimeFormat(i18n.locale, { hour: '2-digit', minute: '2-digit' }).format(at)
  if (sameDay(at, now)) return t(msg`Today ${time}`)
  if (sameDay(at, now + DAY)) return t(msg`Tomorrow ${time}`)
  if (sameDay(at, now - DAY)) return t(msg`Yesterday ${time}`)
  const day = new Intl.DateTimeFormat(i18n.locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(at)
  return t(msg`${day}, ${time}`)
}

export const costText = (usd: number) => `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}`

const HOUR = 60 * 60_000

// The first suggestion for a time of the user's own.
export const nextHour = (now: number) => Math.ceil((now + 1) / HOUR) * HOUR
