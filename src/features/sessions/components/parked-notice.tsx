import { AlarmClockIcon, ArchiveIcon, CheckIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { formatDateTime, setSessionArchived } from '@/features/workspace/utils'

import { unparkSession, useSessionField } from '../utils'

const NOW_TICK_MS = 30_000

type ParkedNoticeProps = { sessionId: string }

export const ParkedNotice = ({ sessionId }: ParkedNoticeProps) => {
  const settledAt = useSessionField(sessionId, 'settledAt') ?? null
  const snoozedUntil = useSessionField(sessionId, 'snoozedUntil') ?? null
  const archivedAt = useSessionField(sessionId, 'archivedAt') ?? null
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (snoozedUntil === null) return
    const timer = setInterval(() => setNow(Date.now()), NOW_TICK_MS)
    return () => clearInterval(timer)
  }, [snoozedUntil])

  const isArchived = archivedAt !== null
  const isSettled = settledAt !== null
  const isSnoozed = snoozedUntil !== null && snoozedUntil > now
  if (!isArchived && !isSettled && !isSnoozed) return null

  const Icon = isArchived ? ArchiveIcon : isSettled ? CheckIcon : AlarmClockIcon
  const message = isArchived
    ? 'This session is archived.'
    : isSettled
      ? 'This session is settled.'
      : `Snoozed until ${formatDateTime(snoozedUntil ?? now)}.`
  return (
    <div
      role="status"
      className="mb-2 flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{message} Sending a prompt brings it back.</span>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => (isArchived ? setSessionArchived(sessionId, false) : unparkSession(sessionId))}
      >
        {isArchived || isSettled ? 'Restore' : 'Wake'}
      </Button>
    </div>
  )
}
