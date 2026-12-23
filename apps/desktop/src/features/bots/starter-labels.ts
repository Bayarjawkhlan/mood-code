import { t } from '@lingui/core/macro'
import { formatClock, formatDate } from '@/lib/dates'
import { translate } from '@/lib/i18n'
import type { StarterTrigger } from '@/lib/ipc'
import { STARTER_EVENTS } from './constants'
import { cronTimes } from './starters'
import type { StarterRepeat } from './starters'

const TIMES_LISTED = 3

const clock = (hour: number, minute: number) => formatClock(new Date(2000, 0, 1, hour, minute))

// 2023-01-01 was a Sunday, so cron day N of that week is 2023-01-(1 + N).
const weekday = (day: number) => formatDate(new Date(2023, 0, 1 + day), { weekday: 'long' })

const repeatText = (repeat: StarterRepeat) => {
  switch (repeat.type) {
    case 'minutes': {
      const every = repeat.every
      return t`Every ${every} minutes`
    }
    case 'hourly': {
      const minute = String(repeat.minute).padStart(2, '0')
      return t`Hourly at :${minute}`
    }
    case 'daily': {
      const time = clock(repeat.hour, repeat.minute)
      return t`Daily at ${time}`
    }
    case 'weekdays': {
      const time = clock(repeat.hour, repeat.minute)
      return t`Weekdays at ${time}`
    }
    case 'weekly': {
      const time = clock(repeat.hour, repeat.minute)
      const days = repeat.weekdays.map(weekday).join(', ')
      return t`Every ${days} at ${time}`
    }
    case 'monthly': {
      const time = clock(repeat.hour, repeat.minute)
      const day = repeat.day
      return t`Monthly on day ${day} at ${time}`
    }
    case 'custom': {
      const found = cronTimes(repeat.cron)
      const first = found?.hours[0]
      const last = found?.hours.at(-1)
      if (!found || first === undefined || last === undefined) {
        const cron = repeat.cron
        return t`Custom (${cron})`
      }
      if (found.hours.length <= TIMES_LISTED) {
        const times = found.hours.map((hour) => clock(hour, found.minute)).join(', ')
        return found.weekdays ? t`Weekdays at ${times}` : t`Daily at ${times}`
      }
      const count = found.hours.length
      const from = clock(first, found.minute)
      const to = clock(last, found.minute)
      return found.weekdays
        ? t`Weekdays, ${count} times from ${from} to ${to}`
        : t`Daily, ${count} times from ${from} to ${to}`
    }
  }
}

export const starterWhenLabel = (when: StarterTrigger['when']) => {
  if (when.type === 'schedule') return repeatText(when.repeat)
  const found = STARTER_EVENTS.find((item) => item.id === when.event)
  const event = found ? translate(found.label) : when.event
  return t`GitHub · ${event}`
}
