import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'

import { ThreadsView } from './threads-view'

const NOW_TICK_MS = 30_000

export const AppSidebar = () => {
  const { t } = useLingui()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), NOW_TICK_MS)
    return () => clearInterval(timer)
  }, [])

  return (
    <aside aria-label={t`Threads`} className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <ThreadsView now={now} />
    </aside>
  )
}
