import { useLingui } from '@lingui/react/macro'
import { RotateCcwIcon } from 'lucide-react'

import { PROVIDER_ACCENTS } from '@/features/models/constants'
import { formatDuration, percentLeft, windowLength, windowTitle } from '@/features/models/utils'
import type { AgentKind, UsageWindow } from '@/lib/ipc'

import { useSettings } from '../store'

type UsageMeterProps = { limit: UsageWindow; provider: AgentKind; now: number }

const USED_HATCH =
  'repeating-linear-gradient(135deg, transparent 0 4px, color-mix(in oklab, var(--foreground) 9%, transparent) 4px 5px)'

export const UsageMeter = ({ limit, provider, now }: UsageMeterProps) => {
  const { t } = useLingui()
  const display = useSettings((state) => state.usageDisplay)

  const left = percentLeft(limit)
  const shown = display === 'used' ? 100 - left : left
  const word = display === 'used' ? t`used` : t`left`
  const resetsIn = limit.resetsAt === null ? null : Math.max(0, limit.resetsAt - now)
  const length = windowLength(limit)
  const timeLeft = resetsIn !== null && length !== null ? Math.min(1, resetsIn / length) : null
  const summary = resetsIn === null ? `${shown}% ${word}` : t`${shown}% ${word}, resets in ${formatDuration(resetsIn)}`

  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] items-center gap-6 px-4 py-3">
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-[13px] text-foreground">{windowTitle(limit)}</span>
        <span className="flex items-baseline gap-1.5">
          <span className="text-2xl leading-8 font-medium tabular-nums text-foreground">{shown}%</span>
          <span className="text-xs text-muted-foreground">{word}</span>
        </span>
      </div>

      <div
        role="img"
        aria-label={`${windowTitle(limit)}: ${summary}`}
        className="relative h-7 overflow-hidden rounded-md bg-muted/60"
        style={{ backgroundImage: USED_HATCH }}
      >
        <div
          className="absolute inset-y-0 left-0 rounded-l-md"
          style={{
            width: `${shown}%`,
            backgroundColor: `color-mix(in oklab, ${PROVIDER_ACCENTS[provider]} 45%, var(--card))`
          }}
        />
        {timeLeft === null ? null : (
          <div
            title={t`Time left in this window`}
            className="absolute inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground/80"
            style={{ left: `${timeLeft * 100}%` }}
          />
        )}
        {resetsIn === null ? null : (
          <span className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-1 rounded bg-background/85 px-1.5 py-0.5 text-[11px] leading-4 tabular-nums text-foreground">
            <RotateCcwIcon className="size-3 text-muted-foreground" aria-hidden />
            {formatDuration(resetsIn)}
          </span>
        )}
      </div>
    </div>
  )
}
