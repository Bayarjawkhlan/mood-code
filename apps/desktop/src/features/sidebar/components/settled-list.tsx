import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { ChevronRightIcon } from 'lucide-react'
import { SETTLED_ROWS } from '../constants'
import { createListReuse, settledThreads } from '../groups'
import { windowOf } from '../settled-window'
import { useRail } from '../store'
import { CompactCard } from './compact-card'

export const SettledList = ({ now }: { now: number }) => {
  const { t } = useLingui()
  const threads = useWorkspace((state) => state.threads)
  const projects = useWorkspace((state) => state.projects)
  const filter = useWorkspace((state) => state.projectFilter)
  const search = useWorkspace((state) => state.search)
  const settledOpen = useRail((state) => state.settledOpen)
  const toggleSettled = useRail((state) => state.toggleSettled)

  const [reuse] = useState(createListReuse)
  const settled = useMemo(
    () => reuse(settledThreads(threads, projects, filter, search)),
    [reuse, threads, projects, filter, search]
  )

  if (settled.length === 0) return null

  const isSearching = search.trim() !== ''
  const isOpen = settledOpen || isSearching
  return (
    <section aria-label={t`Settled`} className='flex min-h-10 flex-col border-t border-line px-2 py-1'>
      <button
        type='button'
        aria-expanded={isOpen}
        disabled={isSearching}
        onClick={toggleSettled}
        className='flex h-8 shrink-0 items-center gap-2 rounded-[3px] pr-1.5 pl-2 text-[13px] text-muted-foreground focus-ring enabled:hover:bg-raise/60 enabled:hover:text-foreground'
      >
        <ChevronRightIcon
          aria-hidden
          className={cn('size-4 shrink-0 p-0.5 transition-transform', isOpen && 'rotate-90')}
        />
        <span className='min-w-0 flex-1 truncate text-left'>
          <Trans>Settled</Trans>
        </span>
        <span className='font-mono text-[11px] tabular-nums'>{settled.length}</span>
      </button>
      {isOpen ? <SettledRows threads={settled} now={now} /> : null}
    </section>
  )
}

const ROW_REM = 3

// Only the cards in view are rendered: each has a menu, a tooltip and a dialog, and there can be hundreds.
const SettledRows = ({ threads, now }: { threads: ReadonlyArray<Thread>; now: number }) => {
  const [first, setFirst] = useState(0)

  const handleScroll = (event: React.UIEvent<HTMLUListElement>) => {
    const list = event.currentTarget
    setFirst(Math.floor((list.scrollTop / list.scrollHeight) * threads.length))
  }

  const { from, to } = windowOf(first, threads.length, SETTLED_ROWS)
  return (
    <ul
      onScroll={handleScroll}
      style={{ maxHeight: `${ROW_REM * SETTLED_ROWS.shown}rem` }}
      className='relative min-h-0 overflow-y-auto overscroll-contain'
    >
      <li aria-hidden style={{ height: `${ROW_REM * from}rem` }} />
      {threads.slice(from, to).map((thread, index) => (
        <li key={thread.id} aria-setsize={threads.length} aria-posinset={from + index + 1}>
          <CompactCard thread={thread} now={now} />
        </li>
      ))}
      <li aria-hidden style={{ height: `${ROW_REM * (threads.length - to)}rem` }} />
    </ul>
  )
}
