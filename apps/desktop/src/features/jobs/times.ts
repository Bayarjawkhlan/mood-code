const HOUR_MS = 60 * 60 * 1000

export const EVENING_HOUR = 22

export const MORNING_HOUR = 9

// The next time a clock shows this hour, by the calendar, so a change to summer time does not move it.
export const nextAt = (hour: number, now: number) => {
  const time = new Date(now)
  time.setHours(hour, 0, 0, 0)
  if (time.getTime() <= now) time.setDate(time.getDate() + 1)
  return time.getTime()
}

// The next full hour, as the first suggestion for a time of the user's own.
export const nextHour = (now: number) => Math.ceil((now + 1) / HOUR_MS) * HOUR_MS
