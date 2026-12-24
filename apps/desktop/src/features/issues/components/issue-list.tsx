import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import type { KeyboardEvent, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { ISSUE_ROW, SKELETON_ROWS } from '../constants'
import type { IssuePages } from '../use-issue-pages'

type IssueListProps<Issue extends { url: string }> = {
  list: IssuePages<Issue>
  onRetry: () => void
  children: (issue: Issue, now: number) => ReactNode
}

export const IssueList = <Issue extends { url: string }>({
  list: { pages, loadMore },
  onRetry,
  children
}: IssueListProps<Issue>) => {
  const { t } = useLingui()

  const handleKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (step === 0 || !(event.target instanceof HTMLElement)) return
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(`[${ISSUE_ROW}]`)]
    const at = rows.indexOf(event.target)
    if (at === -1) return
    event.preventDefault()
    rows[at + step]?.focus()
  }

  const shown = pages?.status === 'ready' ? pages.issues.length : 0
  const leftOut = pages?.status === 'ready' ? pages.leftOut : 0
  const leftOutText =
    leftOut === 0
      ? null
      : plural(leftOut, {
          one: '# issue is not shown, because its link or key is not in Linear’s form.',
          other: '# issues are not shown, because their links or keys are not in Linear’s form.'
        })
  const total = pages?.status === 'ready' ? pages.total : null
  return (
    <ScrollArea className='min-h-0 min-w-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!'>
      {pages === null ? (
        <ul aria-label={t`Loading issues`} aria-busy>
          {Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <li key={index} className='flex items-start gap-2.5 border-b px-4 py-3'>
              <Skeleton className='size-4 rounded-full' />
              <div className='flex flex-1 flex-col gap-1.5'>
                <Skeleton className='h-4 w-2/3' />
                <Skeleton className='h-3 w-1/4' />
              </div>
            </li>
          ))}
        </ul>
      ) : pages.status === 'failed' ? (
        <div role='alert' className='flex flex-col items-start gap-3 p-4'>
          <p className='text-sm text-destructive select-text'>{pages.message}</p>
          <Button size='sm' variant='outline' onClick={onRetry}>
            <Trans>Try again</Trans>
          </Button>
        </div>
      ) : pages.issues.length === 0 && pages.nextCursor === null ? (
        <p className='p-4 text-sm text-muted-foreground'>
          {leftOutText ?? <Trans>No issues under these filters.</Trans>}
        </p>
      ) : (
        <>
          <ul aria-label={t`Issues`} onKeyDown={handleKeyDown}>
            {pages.issues.map((issue) => children(issue, pages.now))}
          </ul>
          <div className='flex flex-wrap items-center justify-center gap-3 p-3 text-xs text-muted-foreground'>
            {pages.moreProblem === null ? null : (
              <span role='alert' className='text-destructive select-text'>
                {pages.moreProblem}
              </span>
            )}
            {leftOutText === null ? null : <span>{leftOutText}</span>}
            {total === null ? null : <span className='tabular-nums'>{t`${shown} of ${total}`}</span>}
            {pages.nextCursor === null ? null : (
              <Button size='sm' variant='outline' disabled={pages.isLoadingMore} onClick={loadMore}>
                {pages.isLoadingMore ? <Spinner /> : null}
                <Trans>Load more</Trans>
              </Button>
            )}
          </div>
        </>
      )}
    </ScrollArea>
  )
}
