import { Trans, useLingui } from '@lingui/react/macro'
import { AlarmClockIcon, ArchiveIcon, CheckIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { setThreadArchived } from '@/features/workspace/utils'
import { formatDateTime, useDateFormat } from '@/lib/dates'

import { unparkThread, useThreadField } from '../utils'

const NOW_TICK_MS = 30_000

type ParkedNoticeProps = { threadId: string }

export const ParkedNotice = ({ threadId }: ParkedNoticeProps) => {
  const { t } = useLingui()
  useDateFormat()

  const settledAt = useThreadField(threadId, 'settledAt') ?? null
  const snoozedUntil = useThreadField(threadId, 'snoozedUntil') ?? null
  const archivedAt = useThreadField(threadId, 'archivedAt') ?? null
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
  const snoozedAt = formatDateTime(snoozedUntil ?? now)
  const message = isArchived
    ? t`This thread is archived. Sending a prompt brings it back.`
    : isSettled
      ? t`This thread is settled. Sending a prompt brings it back.`
      : t`Snoozed until ${snoozedAt}. Sending a prompt brings it back.`
  return (
    <div
      role="status"
      className="mb-2 flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{message}</span>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => (isArchived ? setThreadArchived(threadId, false) : unparkThread(threadId))}
      >
        {isArchived || isSettled ? <Trans>Restore</Trans> : <Trans>Wake</Trans>}
      </Button>
    </div>
  )
}
