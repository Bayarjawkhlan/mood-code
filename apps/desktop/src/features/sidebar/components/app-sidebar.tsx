import { useEffect, useState } from 'react'

import { ThreadsView } from './threads-view'

const NOW_TICK_MS = 30_000

export const AppSidebar = () => {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), NOW_TICK_MS)
    return () => clearInterval(timer)
  }, [])

  return (
    <aside aria-label="Threads" className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <ThreadsView now={now} />
    </aside>
  )
}
