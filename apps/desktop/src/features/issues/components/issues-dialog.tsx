import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useGit } from '@/features/git/store'
import { useIssuesOnBoard } from '@/features/jobs/issues'
import { makeJobOfIssue, makeJobsOfIssues } from '@/features/jobs/utils'
import { useNewThread } from '@/features/new-thread/store'
import { useSettingsPage } from '@/features/settings/store'
import type { Project } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { GhStatus, IssueDetail as Issue, IssueLabel, IssueSummary } from '@/lib/ipc'
import { DEFAULT_FILTERS, SEARCH_DEBOUNCE_MS } from '../constants'
import type { IssueFilters } from '../types'
import { ghProblem, issuePrompt } from '../utils'
import { GhSetup } from './gh-setup'
import { IssueDetail } from './issue-detail'
import { IssueRow } from './issue-row'
import { IssuesToolbar } from './issues-toolbar'

type ListState = { key: string } & (
  | { status: 'ready'; issues: Array<IssueSummary>; total: number; nextCursor: string | null; isLoadingMore: boolean }
  | { status: 'failed'; message: string }
)

const SKELETON_ROWS = 8

type IssuesDialogProps = { root: string; repo: string; project: Project | null; onClose: () => void }

export const IssuesDialog = ({ root, repo, project, onClose }: IssuesDialogProps) => {
  const { t } = useLingui()
  const loadGh = useGit((state) => state.loadGh)
  const onBoard = useIssuesOnBoard()

  const [gh, setGh] = useState<GhStatus | null>(null)
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<IssueFilters>(DEFAULT_FILTERS)
  const [reloads, setReloads] = useState(0)
  const [list, setList] = useState<ListState | null>(null)
  const [labels, setLabels] = useState<Array<IssueLabel> | null>(null)
  const [picked, setPicked] = useState<ReadonlyArray<number>>([])
  const [isAdding, setAdding] = useState(false)
  const [selected, setSelected] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const isReady = gh !== null && ghProblem(gh) === null
  const queryKey = `${JSON.stringify(filters)}#${reloads}`

  useEffect(() => {
    let isCurrent = true
    void loadGh({ force: true }).then((status) => {
      if (isCurrent) setGh(status)
    })
    return () => {
      isCurrent = false
    }
  }, [loadGh])

  useEffect(() => {
    const timer = setTimeout(() => setFilters((current) => ({ ...current, search })), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    if (!isReady) return
    let isCurrent = true
    ipc
      .issuesList(root, { ...filters, after: null })
      .then((page) => {
        if (!isCurrent) return
        setNow(Date.now())
        setList({ key: queryKey, status: 'ready', ...page, isLoadingMore: false })
      })
      .catch((error: unknown) => {
        if (isCurrent) setList({ key: queryKey, status: 'failed', message: String(error) })
      })
    return () => {
      isCurrent = false
    }
  }, [root, filters, queryKey, isReady])

  useEffect(() => {
    if (!isReady) return
    let isCurrent = true
    ipc
      .issuesLabels(root)
      .then((next) => {
        if (isCurrent) setLabels(next)
      })
      .catch(() => {
        if (isCurrent) setLabels([])
      })
    return () => {
      isCurrent = false
    }
  }, [root, isReady])

  const handleOpenSettings = () => {
    onClose()
    useSettingsPage.getState().open('sourceControl')
  }

  const handleRetry = () => {
    setGh(null)
    void loadGh({ force: true }).then(setGh)
  }

  const handleLoadMore = () => {
    if (list?.status !== 'ready' || list.nextCursor === null || list.isLoadingMore) return
    const key = list.key
    setList({ ...list, isLoadingMore: true })
    ipc
      .issuesList(root, { ...filters, after: list.nextCursor })
      .then((page) =>
        setList((current) =>
          current?.key === key && current.status === 'ready'
            ? {
                ...current,
                issues: [...current.issues, ...page.issues],
                nextCursor: page.nextCursor,
                isLoadingMore: false
              }
            : current
        )
      )
      .catch((error: unknown) =>
        setList((current) => (current?.key === key ? { key, status: 'failed', message: String(error) } : current))
      )
  }

  const handleStart = (issue: Issue) => {
    if (!project) return
    onClose()
    useNewThread.getState().open(project.id, issuePrompt(issue))
  }

  const handlePick = (number: number, isPicked: boolean) =>
    setPicked((before) => (isPicked ? [...before, number] : before.filter((other) => other !== number)))

  const handleAdd = async () => {
    if (!project) return
    setAdding(true)
    const failed = await makeJobsOfIssues(root, picked, project.id)
    setAdding(false)
    setPicked(failed)
    if (failed.length === 0) onClose()
  }

  const problem = gh === null ? null : ghProblem(gh)
  const current = list?.key === queryKey ? list : null
  const shown = current?.status === 'ready' ? current.issues.length : 0
  const total = current?.status === 'ready' ? current.total : 0
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className='flex h-[90vh] w-[90vw] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none'>
        <div className='flex shrink-0 items-center border-b px-4 py-3 pr-12'>
          <DialogTitle className='truncate text-sm font-semibold'>{t`Issues · ${repo}`}</DialogTitle>
          <DialogDescription className='sr-only'>{t`GitHub issues of ${repo}`}</DialogDescription>
        </div>
        {gh === null ? (
          <div className='flex flex-1 items-center justify-center'>
            <Spinner />
          </div>
        ) : problem ? (
          <GhSetup
            problem={problem}
            description={t`Issues are read through the GitHub CLI. Run this in a terminal, then retry:`}
            onRetry={handleRetry}
            onOpenSettings={handleOpenSettings}
          />
        ) : (
          <>
            <IssuesToolbar
              search={search}
              filters={filters}
              labels={labels}
              isLoading={current === null}
              onSearch={setSearch}
              onFilters={(patch) => setFilters((previous) => ({ ...previous, ...patch }))}
              onRefresh={() => setReloads((count) => count + 1)}
            />
            <div className='flex min-h-0 flex-1'>
              <ScrollArea className='min-h-0 min-w-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!'>
                {current === null ? (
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
                ) : current.status === 'failed' ? (
                  <p className='p-4 text-sm text-destructive select-text'>{current.message}</p>
                ) : current.issues.length === 0 ? (
                  <p className='p-4 text-sm text-muted-foreground'>
                    <Trans>No issues under these filters.</Trans>
                  </p>
                ) : (
                  <>
                    <ul aria-label={t`Issues`}>
                      {current.issues.map((issue) => (
                        <IssueRow
                          key={issue.number}
                          issue={issue}
                          now={now}
                          isSelected={issue.number === selected}
                          pick={
                            project
                              ? {
                                  isPicked: picked.includes(issue.number),
                                  isOnBoard: onBoard.has(issue.url),
                                  onPick: (isPicked) => handlePick(issue.number, isPicked)
                                }
                              : undefined
                          }
                          onSelect={() => setSelected(issue.number)}
                        />
                      ))}
                    </ul>
                    <div className='flex items-center justify-center gap-3 p-3 text-xs text-muted-foreground'>
                      <span className='tabular-nums'>{t`${shown} of ${total}`}</span>
                      {current.nextCursor ? (
                        <Button size='sm' variant='outline' disabled={current.isLoadingMore} onClick={handleLoadMore}>
                          {current.isLoadingMore ? <Spinner /> : null}
                          <Trans>Load more</Trans>
                        </Button>
                      ) : null}
                    </div>
                  </>
                )}
              </ScrollArea>
              {selected !== null ? (
                <IssueDetail
                  root={root}
                  number={selected}
                  canStart={project !== null}
                  onStart={handleStart}
                  onMakeJob={(issue) => project && makeJobOfIssue(issue, project.id)}
                  onClose={() => setSelected(null)}
                />
              ) : null}
            </div>
            {picked.length > 0 ? (
              <div className='flex shrink-0 items-center justify-end gap-2 border-t px-4 py-3'>
                <span className='mr-auto text-[13px] text-muted-foreground'>
                  <Trans>They wait in Pending until you queue them.</Trans>
                </span>
                <Button size='sm' variant='ghost' disabled={isAdding} onClick={() => setPicked([])}>
                  <Trans>Pick none</Trans>
                </Button>
                <Button size='sm' disabled={isAdding} onClick={() => void handleAdd()}>
                  {isAdding ? <Spinner /> : null}
                  <Plural value={picked.length} one='Add # job' other='Add # jobs' />
                </Button>
              </div>
            ) : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
