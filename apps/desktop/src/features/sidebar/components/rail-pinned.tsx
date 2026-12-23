import { Trans, useLingui } from '@lingui/react/macro'
import { memo, useMemo } from 'react'
import { cn } from '@/lib/utils'
import type { PinnedEntry } from '../groups'
import { useRail } from '../store'
import { BranchGroup } from './branch-row'
import { CompactCard } from './compact-card'
import { RailThreadRow } from './rail-thread-row'

export const RailPinned = ({ entries, now }: { entries: ReadonlyArray<PinnedEntry>; now: number }) => {
  const { t } = useLingui()

  return (
    <section aria-label={t`Pinned threads`} className='flex flex-col gap-px'>
      <div className='flex h-7 items-center gap-1 pr-1 pl-2'>
        <span className='truncate label'>
          <Trans>Pinned threads</Trans>
        </span>
        <span aria-hidden className='mx-1 h-px min-w-2 flex-1 bg-line' />
      </div>
      {entries.map((entry, index) => (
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
