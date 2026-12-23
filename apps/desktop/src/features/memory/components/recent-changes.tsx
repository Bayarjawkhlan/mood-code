import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { useWorkspace } from '@/features/workspace/store'
import { timeAgo, useDateFormat } from '@/lib/dates'
import type { MemoryRecentChange } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, FilePenIcon, FilePlusIcon, FileXIcon } from 'lucide-react'
import { RECENT_SHOWN } from '../constants'
import { useMemory } from '../store'
import { soulFolder } from '../tree'
import { changeSummary, openMemoryLink, undoRecentChange } from '../utils'

const KIND_ICONS = { added: FilePlusIcon, updated: FilePenIcon, removed: FileXIcon } as const

type RecentChangesProps = {
  changes: ReadonlyArray<MemoryRecentChange>
  now: number
  layout?: 'inline' | 'column'
}

export const RecentChanges = ({ changes, now, layout = 'inline' }: RecentChangesProps) => {
  const { t } = useLingui()

  const [isOpen, setIsOpen] = useState(true)
  const [showsAll, setShowsAll] = useState(false)

  const shown = showsAll ? changes : changes.slice(0, RECENT_SHOWN)
  const hidden = changes.length - RECENT_SHOWN
  if (layout === 'column') {
    return (
      <section aria-label={t`Recent changes`} className='flex min-h-0 flex-1 flex-col'>
        <h2 className='flex h-10 shrink-0 items-center border-b border-line px-4 label'>
          <Trans>Recent changes</Trans>
        </h2>
        <ul className='flex min-h-0 flex-1 flex-col overflow-y-auto'>
          {changes.map((change) => (
            <RecentChangeRow key={change.id} change={change} now={now} layout={layout} />
          ))}
        </ul>
      </section>
    )
  }
  return (
    <section aria-label={t`Recent changes`} className='flex flex-col'>
      <button
        type='button'
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className='flex h-7 items-center gap-1 rounded-sm px-1.5 label hover:bg-raise'
      >
        <ChevronRightIcon className={cn('size-3.5 transition-transform', isOpen && 'rotate-90')} />
        <Trans>Recent changes</Trans>
      </button>
      {isOpen ? (
        <ul className='flex flex-col gap-0.5 pb-1'>
          {shown.map((change) => (
            <RecentChangeRow key={change.id} change={change} now={now} layout={layout} />
          ))}
          {hidden > 0 ? (
            <li>
              <Button
                variant='ghost'
                size='xs'
                onClick={() => setShowsAll(!showsAll)}
                className='ml-5 text-muted-foreground'
              >
                {showsAll ? <Trans>Show fewer</Trans> : <Plural value={hidden} one='Show # more' other='Show # more' />}
              </Button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  )
}

type RecentChangeRowProps = { change: MemoryRecentChange; now: number; layout: 'inline' | 'column' }

const RecentChangeRow = ({ change, now, layout }: RecentChangeRowProps) => {
  const { t } = useLingui()
  const folder = soulFolder(change.path)
  const projectName = useMemory((state) => (folder === null ? null : (state.vault?.projects[folder]?.name ?? folder)))
  const thread = useWorkspace((state) =>
    change.threadId === null ? undefined : state.threads.find((candidate) => candidate.id === change.threadId)
  )

  const [isUndoing, setIsUndoing] = useState(false)
  useDateFormat()

  const handleUndo = async () => {
    setIsUndoing(true)
    await undoRecentChange(change)
    setIsUndoing(false)
  }

  const Icon = KIND_ICONS[change.kind]
  const { label: text } = change
  const label = projectName === null ? text : t`Soul of ${projectName}: ${text}`
  const summary = changeSummary(change.kind, timeAgo(change.at, now))
  return (
    <li
      className={cn(
        'group/change flex items-start gap-1.5 hover:bg-raise',
        layout === 'column' ? 'border-b border-line px-4 py-2.5' : 'rounded-sm px-1.5 py-1'
      )}
    >
      <Icon className='mt-0.5 size-3.5 shrink-0 text-muted-foreground' />
      <div className='flex min-w-0 flex-1 flex-col'>
        {change.kind === 'removed' ? (
          <span
            className='truncate text-[13px] text-muted-foreground line-through'
            title={projectName === null ? change.path : label}
          >
            {label}
          </span>
        ) : (
          <button
            type='button'
            onClick={() => openMemoryLink(change.path)}
            title={projectName === null ? change.path : label}
            className='truncate text-left text-[13px] hover:underline'
          >
            {label}
          </button>
        )}
        <span className='flex min-w-0 items-center gap-1 font-mono text-[11px] text-muted-foreground'>
          <span className='shrink-0'>{summary}</span>
          {thread ? (
            <>
              <span aria-hidden>·</span>
              <Link
                to='/threads/$threadId'
                params={{ threadId: thread.id }}
                className='min-w-0 truncate hover:text-foreground hover:underline'
              >
                {thread.title}
              </Link>
            </>
          ) : null}
        </span>
      </div>
      {change.canUndo ? (
        <Button
          variant='ghost'
          size='xs'
          disabled={isUndoing}
          onClick={() => void handleUndo()}
          className='shrink-0 text-muted-foreground'
        >
          <Trans>Undo</Trans>
        </Button>
      ) : null}
    </li>
  )
}
