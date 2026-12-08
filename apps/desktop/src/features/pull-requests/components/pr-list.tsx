import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { ipc } from '@/lib/ipc'
import type { PrRef, PrSummary } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { RotateCwIcon } from 'lucide-react'
import { DEFAULT_FILTERS, DIALOG_REFRESH_MS, SEARCH_DEBOUNCE_MS } from '../constants'
import type { PrFilters, ProjectRepo } from '../types'
import { errorText } from '../utils'
import { PrRow } from './pr-row'
import { PrToolbar } from './pr-toolbar'

type ListState = { key: string; token: string } & (
  | { status: 'ready'; pullRequests: Array<PrSummary>; total: number; nextCursor: string | null; pages: number }
  | { status: 'failed'; message: string }
)

const SKELETON_ROWS = 8

type PrListViewProps = { repos: Array<ProjectRepo> | null; isActive: boolean; onOpen: (pr: PrRef) => void }

export const PrListView = ({ repos, isActive, onOpen }: PrListViewProps) => {
  const { t } = useLingui()

  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<PrFilters>(DEFAULT_FILTERS)
  const [reloads, setReloads] = useState(0)
  const [list, setList] = useState<ListState | null>(null)
  const [isLoadingMore, setLoadingMore] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const pagesRef = useRef(1)

  const queryRepos = (repos ?? [])
    .filter((repo) => !filters.hiddenProjects.includes(repo.projectId))
    .map((repo) => repo.repo)
  const { hiddenProjects: _hidden, ...query } = filters
  const key = JSON.stringify({ query, queryRepos })
  const token = `${key}#${reloads}`
  const hasRepos = queryRepos.length > 0

  useEffect(() => {
    const timer = setTimeout(() => setFilters((current) => ({ ...current, search })), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    if (!isActive || !hasRepos) return
    let isCurrent = true
    const { query: currentQuery, queryRepos: currentRepos } = JSON.parse(key) as {
      query: Omit<PrFilters, 'hiddenProjects'>
      queryRepos: Array<string>
    }
    ipc
      .prList({ ...currentQuery, repos: currentRepos, after: null })
      .then((page) => {
        if (!isCurrent) return
        setNow(Date.now())
        pagesRef.current = 1
        setList({ key, token, status: 'ready', ...page, pages: 1 })
      })
      .catch((error: unknown) => {
        if (isCurrent) setList({ key, token, status: 'failed', message: errorText(error) })
      })
    return () => {
      isCurrent = false
    }
  }, [key, token, isActive, hasRepos])

  // A refresh drops every page after the first, so it waits while more than one is loaded.
  useEffect(() => {
    if (!isActive) return
    const timer = setInterval(() => {
      if (pagesRef.current === 1) setReloads((count) => count + 1)
    }, DIALOG_REFRESH_MS)
    return () => clearInterval(timer)
  }, [isActive])

  const handleRefresh = () => setReloads((count) => count + 1)

  const handleLoadMore = () => {
    if (list?.status !== 'ready' || list.nextCursor === null || isLoadingMore) return
    const loadKey = list.key
    setLoadingMore(true)
    ipc
      .prList({ ...query, repos: queryRepos, after: list.nextCursor })
      .then((page) =>
        setList((current) => {
          if (current?.key !== loadKey || current.status !== 'ready') return current
          pagesRef.current = current.pages + 1
          return {
            ...current,
            pullRequests: [...current.pullRequests, ...page.pullRequests],
            nextCursor: page.nextCursor,
            pages: current.pages + 1
          }
        })
      )
      .catch((error: unknown) =>
        setList((current) =>
          current?.key === loadKey ? { key: loadKey, token, status: 'failed', message: errorText(error) } : current
        )
      )
      .finally(() => setLoadingMore(false))
  }

  const current = list?.key === key ? list : null
  const isFetching = hasRepos && list?.token !== token
  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', !isActive && 'hidden')}>
      <PrToolbar
        search={search}
        filters={filters}
        repos={repos ?? []}
        isLoading={isFetching}
        onSearch={setSearch}
        onFilters={(patch) => setFilters((previous) => ({ ...previous, ...patch }))}
        onRefresh={handleRefresh}
      />
      <ScrollArea className='min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!'>
        {repos !== null && !hasRepos ? (
          <Empty className='p-8'>
            <EmptyHeader>
              <EmptyTitle>
                <Trans>No project has a GitHub remote</Trans>
              </EmptyTitle>
              <EmptyDescription>
                <Trans>Pull requests show for projects whose git remote is on GitHub.</Trans>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : current === null ? (
          <ul aria-label={t`Loading pull requests`} aria-busy>
            {Array.from({ length: SKELETON_ROWS }, (_, index) => (
              <li key={index} className='flex items-start gap-2.5 border-b px-4 py-3'>
                <Skeleton className='size-5 rounded-md' />
                <div className='flex flex-1 flex-col gap-1.5'>
                  <Skeleton className='h-4 w-2/3' />
                  <Skeleton className='h-3 w-1/3' />
                </div>
              </li>
            ))}
          </ul>
        ) : current.status === 'failed' ? (
          <p className='p-4 text-sm text-destructive select-text'>{current.message}</p>
        ) : current.pullRequests.length === 0 ? (
          <Empty className='p-8'>
            <EmptyHeader>
              <EmptyTitle>
                <Trans>No pull requests</Trans>
              </EmptyTitle>
              <EmptyDescription>
                <Trans>Nothing matches this view and these filters.</Trans>
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button size='sm' variant='outline' disabled={isFetching} onClick={handleRefresh}>
                {isFetching ? <Spinner /> : <RotateCwIcon />}
                <Trans>Check again</Trans>
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <>
            <ul aria-label={t`Pull requests`}>
              {current.pullRequests.map((pr) => (
                <PrRow
                  key={`${pr.repo}#${pr.number}`}
                  pr={pr}
                  repos={repos ?? []}
                  now={now}
                  onOpen={() => onOpen({ repo: pr.repo, number: pr.number })}
                />
              ))}
            </ul>
            <ListFooter
              shown={current.pullRequests.length}
              total={current.total}
              canLoadMore={current.nextCursor !== null}
              isLoadingMore={isLoadingMore}
              onLoadMore={handleLoadMore}
            />
          </>
        )}
      </ScrollArea>
    </div>
  )
}

type ListFooterProps = {
  shown: number
  total: number
  canLoadMore: boolean
  isLoadingMore: boolean
  onLoadMore: () => void
}

const ListFooter = ({ shown, total, canLoadMore, isLoadingMore, onLoadMore }: ListFooterProps) => {
  const { t } = useLingui()
  return (
    <div className='flex items-center justify-center gap-3 p-3 text-xs text-muted-foreground'>
      <span className='tabular-nums'>{t`${shown} of ${total}`}</span>
      {canLoadMore ? (
        <Button size='sm' variant='outline' disabled={isLoadingMore} onClick={onLoadMore}>
          {isLoadingMore ? <Spinner /> : null}
          <Trans>Load more</Trans>
        </Button>
      ) : null}
    </div>
  )
}
