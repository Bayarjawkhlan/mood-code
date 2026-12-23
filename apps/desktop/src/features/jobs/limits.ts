import type { ModelChoice } from '@/features/models/types'
import type { UsageWindow } from '@/lib/ipc'
import { LIMIT_RETRY_MS } from './constants'
import type { Job, JobFacts, JobSpent } from './types'

export type LimitKind = 'time' | 'tokens' | 'cost'

export const spentOf = (facts: JobFacts | null): JobSpent => ({
  workedMs: facts?.workedMs ?? 0,
  tokens: facts?.tokens ?? 0,
  costUsd: facts?.costUsd ?? 0
})

const NOTHING_SPENT = spentOf(null)

// Counted from the last time the user told the job to go on. Tokens and cost are known once a turn has ended.
export const overLimit = ({ limits, granted }: Pick<Job, 'limits' | 'granted'>, facts: JobFacts | null) => {
  const from = granted ?? NOTHING_SPENT
  const now = spentOf(facts)
  const { minutes, tokens, costUsd } = limits
  if (minutes !== null && now.workedMs - from.workedMs >= minutes * 60_000) return 'time'
  if (tokens !== null && now.tokens - from.tokens >= tokens) return 'tokens'
  if (costUsd !== null && now.costUsd - from.costUsd >= costUsd) return 'cost'
  return null
}

export type HighUsage = { percent: number; at: number }

type Usage = { windows: ReadonlyArray<UsageWindow>; fetchedAt: number | null }

const isAbout = (window: UsageWindow, choice: ModelChoice) =>
  window.kind !== 'weeklyModel' || (choice.model ?? '').toLowerCase().includes(window.label.toLowerCase())

// A window that has reset counts no more, and neither does an old reading of one that never said when it resets.
export const highUsage = (
  { windows, fetchedAt }: Usage,
  choice: ModelChoice,
  { stopAt, now }: { stopAt: number; now: number }
): HighUsage | null => {
  const high = windows
    .filter((window) => isAbout(window, choice) && Math.round(window.usedFraction * 100) >= stopAt)
    .map(({ usedFraction, resetsAt }) => ({
      percent: Math.round(usedFraction * 100),
      at: resetsAt ?? (fetchedAt ?? 0) + LIMIT_RETRY_MS
    }))
    .filter(({ at }) => at > now)
  return high.toSorted((a, b) => b.at - a.at)[0] ?? null
}
