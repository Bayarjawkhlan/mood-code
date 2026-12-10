import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { InboxView } from '@/features/inbox/components/inbox-view'
import { useLayout } from '@/features/shell/store'
import { ThreadsView } from './threads-view'

const NOW_TICK_MS = 30_000

export const AppSidebar = () => {
  const { t } = useLingui()
  const workspacePage = useLayout((state) => state.workspacePage)

  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), NOW_TICK_MS)
    return () => clearInterval(timer)
  }, [])

  const isInbox = workspacePage === 'inbox'
  return (
    <aside
      aria-label={isInbox ? t`Inbox` : t`Threads`}
      className='flex h-full flex-col bg-sidebar text-sidebar-foreground'
    >
      {isInbox ? <InboxView /> : <ThreadsView now={now} />}
    </aside>
  )
}
