import { Trans, useLingui } from '@lingui/react/macro'
import type { KeyboardEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { baseName } from '@/features/files/paths'
import { formatWhen } from '@/features/schedules/utils'
import { ClockIcon, InboxIcon } from 'lucide-react'
import { INBOX_SECTIONS } from '../constants'
import { entryAfter, inboxEntries } from '../sections'
import type { Inbox, UpcomingRun } from '../types'
import { markAllRead, openSchedule, sectionEmptyText, sectionLabel } from '../utils'
import { InboxRow } from './inbox-row'

type InboxListProps = {
  inbox: Inbox
  upcoming: Array<UpcomingRun>
  now: number
  selectedId: string | null
  onSelect: (threadId: string) => void
  onOpen: (threadId: string) => void
}

export const InboxList = ({ inbox, upcoming, now, selectedId, onSelect, onOpen }: InboxListProps) => {
  const { t } = useLingui()
  const navigate = useNavigate()

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const focusedId = event.target instanceof HTMLElement ? event.target.dataset.inboxRow : undefined
    if (focusedId === undefined) return
    if (event.key === 'Enter') {
      event.preventDefault()
      onOpen(focusedId)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const next = entryAfter(inbox, focusedId, event.key === 'ArrowDown' ? 1 : -1)
    if (!next) return
    onSelect(next.thread.id)
    event.currentTarget
      .querySelector<HTMLElement>(`[data-inbox-row="${CSS.escape(next.thread.id)}"]`)
      ?.focus({ preventScroll: false })
  }

  const entries = inboxEntries(inbox)
  const hasUnread = entries.some((entry) => entry.thread.unread)
  if (entries.length === 0 && upcoming.length === 0) {
    return (
      <Empty className='min-w-0 flex-1'>
        <EmptyHeader>
          <EmptyMedia variant='icon'>
            <InboxIcon />
          </EmptyMedia>
          <EmptyTitle>
            <Trans>All caught up</Trans>
          </EmptyTitle>
          <EmptyDescription>
            <Trans>
              Threads that wait for you, threads an agent is working on and finished threads you have not opened show
              here.
            </Trans>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <div onKeyDown={handleKeyDown} className='min-h-0 min-w-0 flex-1 overflow-y-auto pb-6'>
      {INBOX_SECTIONS.map((section, index) => {
        const sectionEntries = inbox[section]
        const label = sectionLabel(section)
        return (
          <section key={section} aria-label={label}>
            <h2 className='flex h-11 items-center gap-2 border-b border-line px-7'>
              <span className='label'>{label}</span>
              <span className='label tabular-nums'>{sectionEntries.length}</span>
              <span aria-hidden className='mx-2 h-px flex-1 bg-line' />
              {index === 0 ? (
                <button
                  type='button'
                  disabled={!hasUnread}
                  onClick={() => markAllRead(inbox)}
                  className='rounded-[3px] px-1.5 py-0.5 text-[13px] text-fg2 focus-ring hover:bg-raise hover:text-foreground disabled:opacity-40'
                >
                  <Trans>Mark all read</Trans>
                </button>
              ) : null}
            </h2>
            {sectionEntries.length === 0 ? (
              <p className='border-b border-line px-7 py-3 text-[13px] text-muted-foreground/80'>
                {sectionEmptyText(section)}
              </p>
            ) : (
              <ul aria-label={t`${label} threads`}>
                {sectionEntries.map((entry) => (
                  <InboxRow
                    key={entry.thread.id}
                    entry={entry}
                    now={now}
                    isSelected={entry.thread.id === selectedId}
                    onSelect={onSelect}
                    onOpen={onOpen}
                  />
                ))}
              </ul>
            )}
          </section>
        )
      })}
      {upcoming.length > 0 ? (
        <section aria-label={t`Up next`}>
          <h2 className='flex h-11 items-center gap-2 px-7'>
            <span className='label'>
              <Trans>Up next</Trans>
            </span>
            <span aria-hidden className='mx-2 h-px flex-1 bg-line' />
          </h2>
          <ul aria-label={t`Upcoming automation runs`}>
            {upcoming.map((run) => (
              <li key={run.scheduleId}>
                <button
                  type='button'
                  onClick={() => openSchedule(run.scheduleId, navigate)}
                  className='flex w-full items-center gap-3 px-7 py-2 text-left outline-none hover:bg-raise/50 focus-visible:bg-raise/50'
                >
                  <ClockIcon aria-hidden className='size-3.5 shrink-0 text-muted-foreground' />
                  <span className='min-w-0 truncate text-[14px]'>{run.name}</span>
                  {run.folder === null ? null : (
                    <span className='min-w-0 shrink-[10] truncate font-mono text-[11.5px] text-muted-foreground'>
                      {baseName(run.folder)}
                    </span>
                  )}
                  <span className='shrink-0 font-mono text-[11.5px] text-muted-foreground'>
                    {formatWhen(run.at, now)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
