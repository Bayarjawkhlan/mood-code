import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { useSettings } from '@/features/settings/store'
import type { TimeFormat } from '@/features/settings/types'
import { formattingLocale } from './i18n'

const HOUR_CYCLES: Record<TimeFormat, Intl.DateTimeFormatOptions['hourCycle']> = {
  system: undefined,
  '12h': 'h12',
  '24h': 'h23'
}

export const CLOCK: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
export const DAY: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }
export const WEEKDAY_DAY: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }
const DATE_TIME: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }
export const MEDIUM_DATE: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }

export const formatDate = (time: number | Date, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(formattingLocale(), {
    ...options,
    hourCycle: HOUR_CYCLES[useSettings.getState().timeFormat]
  }).format(time)

export const formatClock = (time: number | Date) => formatDate(time, CLOCK)

export const formatDateTime = (time: number | Date) => formatDate(time, DATE_TIME)

export const isSameDay = (a: number | Date, b: number | Date) =>
  new Date(a).toDateString() === new Date(b).toDateString()

// "5m", "2h", "3d"; null under a minute.
export const compactAge = (time: number, now: number) => {
  const minutes = Math.floor((now - time) / 60_000)
  if (minutes < 1) return null
  if (minutes < 60) return t`${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t`${hours}h`
  const days = Math.floor(hours / 24)
  return t`${days}d`
}

export const timeAgo = (time: number, now: number) => {
  const age = compactAge(time, now)
  return age === null ? t`just now` : t`${age} ago`
}

const AGE_STEPS = [
  ['year', 365 * 24 * 60],
  ['month', 30 * 24 * 60],
  ['week', 7 * 24 * 60],
  ['day', 24 * 60],
  ['hour', 60],
  ['minute', 1]
] as const

// "3 months ago", "yesterday": for times that may be years back.
export const longAgo = (time: number, now: number) => {
  const minutes = Math.floor((now - time) / 60_000)
  const [unit, size] = AGE_STEPS.find(([, step]) => minutes >= step) ?? ['minute', 1]
  if (minutes < 1) return t`just now`
  return new Intl.RelativeTimeFormat(formattingLocale(), { numeric: 'auto' }).format(-Math.floor(minutes / size), unit)
}

// Re-renders the caller when the language or the time format changes, so its formatted dates follow.
export const useDateFormat = () => {
  useLingui()
  return useSettings((state) => state.timeFormat)
}
