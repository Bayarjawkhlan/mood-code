import { GaugeIcon, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'

import {
  cancelLimitResume,
  dismissLimit,
  resumeAfterLimitNow,
  scheduleLimitResume,
  useSessionField
} from '../utils'

const NOW_TICK_MS = 30_000

const clock = (timestamp: number, now: number) => {
  const date = new Date(timestamp)
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return date.toDateString() === new Date(now).toDateString()
    ? time
    : `${date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} ${time}`
}

type LimitNoticeProps = { sessionId: string }

export const LimitNotice = ({ sessionId }: LimitNoticeProps) => {
  const limit = useSessionField(sessionId, 'limit')
  const turnStartedAt = useSessionField(sessionId, 'turnStartedAt') ?? null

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
  const message =
    resumeAt !== null
      ? `Resumes ${clock(resumeAt, now)}`
      : resetsAt === null
        ? 'Reset time unknown. Resume by hand when the limit resets.'
        : `${hasReset ? 'Reset' : 'Resets'} ${clock(resetsAt, now)}`
  return (
    <div
      role="status"
      className="mb-2 flex items-center gap-2 rounded-lg border border-git-modified/40 bg-git-modified/10 px-3 py-1.5 text-xs text-muted-foreground"
    >
      <GaugeIcon aria-hidden className="size-3.5 shrink-0 text-git-modified" />
      <span className="min-w-0 flex-1 truncate">
        <span className="text-foreground">Usage limit reached.</span> {message}
      </span>
      {resumeAt !== null ? (
        <Button variant="ghost" size="xs" onClick={() => cancelLimitResume(sessionId)}>
          Cancel auto-resume
        </Button>
      ) : resetsAt !== null && !hasReset ? (
        <Button variant="ghost" size="xs" onClick={() => void scheduleLimitResume(sessionId)}>
          Resume at reset
        </Button>
      ) : (
        <Button variant="ghost" size="xs" onClick={() => resumeAfterLimitNow(sessionId)}>
          Resume now
        </Button>
      )}
      <IconTooltip label="Dismiss">
        <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={() => dismissLimit(sessionId)}>
          <XIcon />
        </Button>
      </IconTooltip>
    </div>
  )
}
