import { Trans, useLingui } from '@lingui/react/macro'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { useNow } from '@/hooks/use-now'
import { InboxIcon } from 'lucide-react'
import { INBOX_SECTIONS } from '../constants'
import { inboxCount } from '../sections'
import { sectionEmptyText, sectionLabel, useInbox } from '../utils'
import { InboxRow } from './inbox-row'

const NOW_TICK_MS = 30_000

export const InboxView = () => {
  const { t } = useLingui()
  const now = useNow(NOW_TICK_MS)

  const inbox = useInbox(now)

  const total = inboxCount(inbox) + inbox.working.length
  return (
    <div className='flex min-h-0 min-w-0 flex-1 flex-col'>
      <header className='flex h-9 shrink-0 items-baseline gap-2 px-3 pt-1.5'>
        <h1 className='text-[13px] font-medium'>
          <Trans>Inbox</Trans>
        </h1>
        <span className='truncate text-xs text-muted-foreground'>
          <Trans>Every project and environment</Trans>
        </span>
      </header>
      <div className='min-h-0 flex-1 overflow-y-auto px-1.5 pt-1 pb-2.5'>
        {total === 0 ? (
          <Empty className='h-full'>
            <EmptyHeader>
              <EmptyMedia variant='icon'>
                <InboxIcon />
              </EmptyMedia>
              <EmptyTitle>
                <Trans>All caught up</Trans>
              </EmptyTitle>
              <EmptyDescription>
                <Trans>
                  Threads that wait for you, threads an agent is working on and finished threads you have not opened
                  show here.
                </Trans>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className='flex flex-col gap-4'>
            {INBOX_SECTIONS.map((section) => {
              const entries = inbox[section]
              const label = sectionLabel(section)
              return (
                <section key={section} aria-label={label} className='flex flex-col gap-1'>
                  <h2 className='flex h-7 items-center gap-2 px-1.5 text-xs font-medium text-muted-foreground'>
                    {label}
                    <span className='tabular-nums'>{entries.length}</span>
                  </h2>
                  {entries.length === 0 ? (
                    <p className='px-1.5 text-[13px] text-muted-foreground/70'>{sectionEmptyText(section)}</p>
                  ) : (
                    <ul aria-label={t`${label} threads`} className='flex flex-col gap-1'>
                      {entries.map((entry) => (
                        <InboxRow key={entry.thread.id} entry={entry} now={now} />
                      ))}
                    </ul>
                  )}
                </section>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
