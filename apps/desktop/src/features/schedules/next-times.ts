import { useEffect } from 'react'
import { ipc } from '@/lib/ipc'
import type { Repeat } from '@/lib/ipc'
import { PREVIEW_COUNT, PREVIEW_REFRESH_MS } from './constants'
import { useSchedules } from './store'
import type { DraftTrigger, Schedule } from './types'

// A cached next time holds until it passes; a repeat with none never goes stale.
export const isStale = (cached: { at: number | null } | undefined, now: number) =>
  cached === undefined || (cached.at !== null && cached.at <= now)

const cache = new Map<string, { at: number | null }>()
// The phone's publisher asks on every busy tick, so one lookup per repeat is shared until it answers.
const asking = new Map<string, Promise<number | null>>()

const nextOfRepeat = (repeat: Repeat, now: number): Promise<number | null> => {
  const key = JSON.stringify(repeat)
  const cached = cache.get(key)
  if (cached && !isStale(cached, now)) return Promise.resolve(cached.at)
  const pending =
    asking.get(key) ??
    ipc
      .schedulePreview(repeat, 1)
      .then((times) => times[0] ?? null)
      .catch(() => null)
      .then((at) => {
        cache.set(key, { at })
        asking.delete(key)
        return at
      })
  asking.set(key, pending)
  return pending
}

export const nextTimeOf = async (schedule: Pick<Schedule, 'triggers' | 'enabled'>, now: number) => {
  if (!schedule.enabled || useSchedules.getState().isAllPaused) return null
  const times = await Promise.all(
    schedule.triggers.map(({ when, anchorAt }) => {
      if (when.type === 'schedule') return nextOfRepeat(when.repeat, now)
      return Promise.resolve(when.type === 'once' && when.at > anchorAt ? when.at : null)
    })
  )
  const known = times.filter((time) => time !== null)
  return known.length === 0 ? null : Math.min(...known)
}

export const refreshNextTimes = async () => {
  const now = Date.now()
  const { schedules } = useSchedules.getState()
  const pairs = await Promise.all(
    schedules.map(async (schedule) => [schedule.id, await nextTimeOf(schedule, now)] as const)
  )
  const nextTimes = Object.fromEntries(pairs.flatMap(([id, at]) => (at === null ? [] : [[id, at]])))
  if (JSON.stringify(nextTimes) !== JSON.stringify(useSchedules.getState().nextTimes))
    useSchedules.setState({ nextTimes })
}

export const useNextTimes = () => {
  const schedules = useSchedules((state) => state.schedules)
  const isAllPaused = useSchedules((state) => state.isAllPaused)
  const nextTimes = useSchedules((state) => state.nextTimes)

  useEffect(() => {
    void refreshNextTimes()
    const timer = setInterval(() => void refreshNextTimes(), PREVIEW_REFRESH_MS)
    return () => clearInterval(timer)
  }, [schedules, isAllPaused])

  return nextTimes
}

export const nextTimesOf = async (triggers: ReadonlyArray<DraftTrigger>, count = PREVIEW_COUNT) => {
  const now = Date.now()
  const lists = await Promise.all(
    triggers.map(({ when }) => {
      if (when.type === 'schedule') return ipc.schedulePreview(when.repeat, count).catch(() => [])
      return Promise.resolve(when.type === 'once' && when.at > now ? [when.at] : [])
    })
  )
  return [...new Set(lists.flat())].sort((a, b) => a - b).slice(0, count)
}
