import { useLingui } from '@lingui/react/macro'
import { memo, useMemo } from 'react'
import { useWorkspace } from '@/features/workspace/store'
import { cn } from '@/lib/utils'
import type { PinnedEntry } from '../groups'
import { urgentRing } from '../sections'
import { useRail } from '../store'
import { summaryRing } from '../tree'
import { useNeedsYou } from '../use-needs-you'
import { useSection } from '../use-section'
import { BranchGroup } from './branch-row'
import { CompactCard } from './compact-card'
import { RailThreadRow } from './rail-thread-row'
import { SectionHeader } from './section-header'

export const RailPinned = ({ entries, now }: { entries: ReadonlyArray<PinnedEntry>; now: number }) => {
  const { t } = useLingui()
  const isSearching = useWorkspace((state) => state.search.trim() !== '' || state.projectFilter !== null)
  const needsYou = useNeedsYou()

  const { isFolded } = useSection('pinned', isSearching)
  const threads = entries.flatMap((entry) => (entry.kind === 'thread' ? entry.rows : entry.node.rows))
  const ring = summaryRing(
    threads.map((row) => row.thread),
    needsYou
  )
  const shown = isFolded ? [] : entries
  return (
    <section aria-label={t`Pinned threads`} className='flex flex-col gap-px'>
      <SectionHeader
        id='pinned'
        label={t`Pinned threads`}
        isFolded={isFolded}
        isLocked={isSearching}
        count={entries.length}
        ring={urgentRing([ring])}
      />
      {shown.map((entry, index) => (
        <PinnedRow
          key={entry.key}
          entry={entry}
          above={entries[index - 1]?.key ?? null}
          below={entries[index + 1]?.key ?? null}
          now={now}
        />
      ))}
    </section>
  )
}

type PinnedRowProps = { entry: PinnedEntry; above: string | null; below: string | null; now: number }

const PinnedRow = memo(({ entry, above, below, now }: PinnedRowProps) => {
  const { key } = entry
  const mark = useRail((state) => (state.pinMark?.id === key ? state.pinMark.side : null))

  const spot = useMemo(() => ({ key, above, below }), [key, above, below])

  return (
    <div
      data-pin-key={key}
      className={cn(
        'relative flex flex-col gap-px',
        mark === 'before' && 'before:absolute before:inset-x-1 before:-top-px before:h-0.5 before:bg-signal',
        mark === 'after' && 'after:absolute after:inset-x-1 after:-bottom-px after:h-0.5 after:bg-signal'
      )}
    >
      {entry.kind === 'worktree' ? (
        <BranchGroup node={entry.node} project={entry.project} now={now} spot={spot} />
      ) : (
        entry.rows.map(({ thread, depth }) =>
          depth === 0 ? (
            <CompactCard key={thread.id} thread={thread} now={now} spot={spot} />
          ) : (
            <RailThreadRow key={thread.id} thread={thread} now={now} depth={depth} bucket='active' showsBranch />
          )
        )
      )}
    </div>
  )
})

PinnedRow.displayName = 'PinnedRow'
