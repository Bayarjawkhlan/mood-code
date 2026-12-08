import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useNow } from '@/hooks/use-now'
import { cn } from '@/lib/utils'
import { InboxIcon } from 'lucide-react'
import { inboxCount } from '../sections'
import { useInbox } from '../utils'

const NOW_TICK_MS = 60_000

export const InboxButton = () => {
  const { t } = useLingui()
  const now = useNow(NOW_TICK_MS)

  const count = inboxCount(useInbox(now))

  return (
    <IconTooltip label={t`Inbox`} command='view.inbox'>
      <Link
        to='/threads/inbox'
        aria-label={
          count > 0
            ? plural(count, {
                one: 'Inbox, # thread needs you or is unread',
                other: 'Inbox, # threads need you or are unread'
              })
            : t`Inbox`
        }
        className='relative flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'
      >
        <InboxIcon className='size-4' />
        {count > 0 ? (
          <span
            aria-hidden
            className={cn(
              'absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[#61afef] px-1 text-[9px] leading-none font-semibold text-white tabular-nums',
              count > 99 && 'px-0.5'
            )}
          >
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
      </Link>
    </IconTooltip>
  )
}
