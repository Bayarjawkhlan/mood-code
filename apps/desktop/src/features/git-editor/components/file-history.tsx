import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName } from '@/features/files/paths'
import { useNow } from '@/hooks/use-now'
import { formatDateTime, longAgo, useDateFormat } from '@/lib/dates'
import { XIcon } from 'lucide-react'
import { closeHistory, loadMoreHistory, openEntry } from '../history'
import { useGitEditor } from '../store'
import type { HistoryList } from '../types'
import { shortId } from '../versions'

const TICK_MS = 60_000

export const FileHistory = ({ history }: { history: HistoryList }) => {
  const { t } = useLingui()
  const focusCount = useGitEditor((state) => state.historyFocus)
  const now = useNow(TICK_MS)
  useDateFormat()

  const closeRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  const { path, lines, entries, hasMore, isLoading, error } = history
  const isEmpty = entries.length === 0

  // The first commit, or the button to leave while there is none yet.
  useEffect(() => {
    const first = listRef.current?.querySelector('button')
    if (first) first.focus()
    else closeRef.current?.focus()
  }, [focusCount, isEmpty])

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeHistory()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const buttons = [...(listRef.current?.querySelectorAll('button') ?? [])]
    const at = buttons.findIndex((button) => button === document.activeElement)
    const next = buttons[event.key === 'ArrowDown' ? at + 1 : at - 1]
    if (!next) return
    event.preventDefault()
    next.focus()
  }

  const name = baseName(path)
  const from = lines?.from ?? 0
  const to = lines?.to ?? 0
  return (
    <section aria-label={t`History of ${name}`} onKeyDown={handleKeyDown} className='flex min-h-0 flex-1 flex-col'>
      <div className='flex h-8 shrink-0 items-center gap-1.5 border-y border-line pr-1.5 pl-3 text-xs'>
        <FileIcon name={name} className='size-3.5 shrink-0' />
        <span title={path} className='min-w-0 flex-1 truncate'>
          {lines === null ? (
            <Trans>History of {name}</Trans>
          ) : from === to ? (
            <Trans>
              History of {name}, line {from}
            </Trans>
          ) : (
            <Trans>
              History of {name}, lines {from} to {to}
            </Trans>
          )}
        </span>
        <button
          ref={closeRef}
          type='button'
          aria-label={t`Close the history`}
          title={t`Close the history`}
          onClick={closeHistory}
          className='icon-action size-6! focus-ring'
        >
          <XIcon />
        </button>
      </div>
      <div className='min-h-0 flex-1 overflow-y-auto p-1.5'>
        <ul ref={listRef} className='flex flex-col'>
          {entries.map((entry) => (
            <li key={entry.id}>
              <button
                type='button'
                title={formatDateTime(entry.time * 1000)}
                onClick={(event) => openEntry(history, entry, event.detail === 1)}
                className='flex w-full flex-col rounded px-1.5 py-1 text-left focus-ring hover:bg-sidebar-accent'
              >
                <span className='w-full truncate text-xs'>{entry.summary}</span>
                <span className='flex w-full gap-1.5 text-[11px] text-muted-foreground'>
                  <span className='min-w-0 truncate'>{entry.author}</span>
                  <span className='shrink-0'>{longAgo(entry.time * 1000, now)}</span>
                  <span className='ml-auto shrink-0 font-mono'>{shortId(entry.id)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {isLoading ? (
          <p role='status' className='flex items-center gap-2 p-2 text-xs text-muted-foreground'>
            <Spinner className='size-3.5' />
            <Trans>Reading the history…</Trans>
          </p>
        ) : error !== null ? (
          <p role='alert' className='p-2 text-xs break-words text-destructive'>
            {error}
          </p>
        ) : hasMore ? (
          <Button size='xs' variant='ghost' className='w-full' onClick={loadMoreHistory}>
            <Trans>Show more</Trans>
          </Button>
        ) : isEmpty ? (
          <p className='p-2 text-xs text-muted-foreground'>
            <Trans>No commits found.</Trans>
          </p>
        ) : null}
      </div>
    </section>
  )
}
