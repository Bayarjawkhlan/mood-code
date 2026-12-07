import { Trans, useLingui } from '@lingui/react/macro'
import { GaugeIcon, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { CLOCK, formatClock, formatDate, isSameDay, useDateFormat, WEEKDAY_DAY } from '@/lib/dates'

import {
  cancelLimitResume,
  dismissLimit,
  resumeAfterLimitNow,
  scheduleLimitResume,
  useThreadField
} from '../utils'

const NOW_TICK_MS = 30_000

const clock = (timestamp: number, now: number) =>
  isSameDay(timestamp, now) ? formatClock(timestamp) : formatDate(timestamp, { ...WEEKDAY_DAY, ...CLOCK })

type LimitNoticeProps = { threadId: string }

export const LimitNotice = ({ threadId }: LimitNoticeProps) => {
  const { t } = useLingui()
  useDateFormat()

  const limit = useThreadField(threadId, 'limit')
  const turnStartedAt = useThreadField(threadId, 'turnStartedAt') ?? null

  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!limit) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), NOW_TICK_MS)
    return () => clearInterval(timer)
  }, [limit])

  if (!limit || turnStartedAt !== null) return null

  const { resetsAt, resumeAt } = limit
  const hasReset = resetsAt !== null && resetsAt <= now
  const resumeTime = resumeAt === null ? '' : clock(resumeAt, now)
  const resetTime = resetsAt === null ? '' : clock(resetsAt, now)
  const message =
    resumeAt !== null
      ? t`Resumes ${resumeTime}`
      : resetsAt === null
        ? t`Reset time unknown. Resume by hand when the limit resets.`
        : hasReset
          ? t`Reset ${resetTime}`
          : t`Resets ${resetTime}`
  return (
    <div
      role="status"
      className="mb-2 flex items-center gap-2 rounded-lg border border-git-modified/40 bg-git-modified/10 px-3 py-1.5 text-xs text-muted-foreground"
    >
      <GaugeIcon aria-hidden className="size-3.5 shrink-0 text-git-modified" />
      <span className="min-w-0 flex-1 truncate">
        <span className="text-foreground">
          <Trans>Usage limit reached.</Trans>
        </span>{' '}
        {message}
      </span>
      {resumeAt !== null ? (
        <Button variant="ghost" size="xs" onClick={() => cancelLimitResume(threadId)}>
          <Trans>Cancel auto-resume</Trans>
        </Button>
      ) : resetsAt !== null && !hasReset ? (
        <Button variant="ghost" size="xs" onClick={() => void scheduleLimitResume(threadId)}>
          <Trans>Resume at reset</Trans>
        </Button>
      ) : (
        <Button variant="ghost" size="xs" onClick={() => resumeAfterLimitNow(threadId)}>
          <Trans>Resume now</Trans>
        </Button>
      )}
      <IconTooltip label={t`Dismiss`}>
        <Button variant="ghost" size="icon-xs" aria-label={t`Dismiss`} onClick={() => dismissLimit(threadId)}>
          <XIcon />
        </Button>
      </IconTooltip>
    </div>
  )
}
