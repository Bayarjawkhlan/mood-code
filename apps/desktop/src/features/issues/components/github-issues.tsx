import { useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useState } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { useGit } from '@/features/git/store'
import { useIssuesOnBoard } from '@/features/jobs/issues'
import { makeJobOfIssue } from '@/features/jobs/utils'
import { useNewThread } from '@/features/new-thread/store'
import { useSettingsPage } from '@/features/settings/store'
import type { Project } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { GhStatus, IssueDetail as Issue, IssueLabel, IssueSummary } from '@/lib/ipc'
import { DEFAULT_FILTERS, ISSUES_PANEL, SEARCH_DEBOUNCE_MS } from '../constants'
import { isPicked, withPick } from '../picks'
import type { IssueFilters } from '../types'
import { useIssuePages } from '../use-issue-pages'
import type { Picking } from '../use-picking'
import { ghProblem, issuePrompt, timeAgo } from '../utils'
import { GhSetup } from './gh-setup'
import { IssueDetail } from './issue-detail'
import { IssueList } from './issue-list'
import { IssueRow } from './issue-row'
import { IssuesToolbar } from './issues-toolbar'
import { PickBar } from './pick-bar'

type GithubIssuesProps = {
  root: string
  project: Project | null
  picking: Picking
  isLocked: boolean
  onClose: () => void
}

export const GithubIssues = ({ root, project, picking, isLocked, onClose }: GithubIssuesProps) => {
  const { t } = useLingui()
  const loadGh = useGit((state) => state.loadGh)
  const onBoard = useIssuesOnBoard()

  const [gh, setGh] = useState<GhStatus | null>(null)
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<IssueFilters>(DEFAULT_FILTERS)
  const [labels, setLabels] = useState<Array<IssueLabel> | null>(null)
  const [selected, setSelected] = useState<number | null>(null)

  const isReady = gh !== null && ghProblem(gh) === null
  const load = useCallback((after: string | null) => ipc.issuesList(root, { ...filters, after }), [root, filters])
  const list = useIssuePages(isReady ? load : null)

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
    const timer = setTimeout(
      () => setFilters((current) => (current.search === search ? current : { ...current, search })),
      SEARCH_DEBOUNCE_MS
    )
    return () => clearTimeout(timer)
  }, [search])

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

  const handleRefresh = () => setFilters((current) => ({ ...current }))

  const handleStart = (issue: Issue) => {
    if (!project) return
    onClose()
    useNewThread.getState().open(project.id, issuePrompt(issue))
  }

  const handleAdd = () => {
    const shown = list.pages?.status === 'ready' ? list.pages.issues.map(({ number }) => String(number)) : []
    void picking.addAll(root, shown)
  }

  if (gh === null) {
    return (
      <div className='flex flex-1 items-center justify-center'>
        <Spinner />
      </div>
    )
  }
  const problem = ghProblem(gh)
  if (problem) {
    return (
      <GhSetup
        problem={problem}
        description={t`Issues are read through the GitHub CLI. Run this in a terminal, then retry:`}
        onRetry={handleRetry}
        onOpenSettings={handleOpenSettings}
      />
    )
  }

  const row = (issue: IssueSummary, now: number) => {
    const { number, author, url } = issue
    const age = timeAgo(issue.updatedAt, now)
    const pick = { place: root, placeName: project?.name ?? '', id: String(number), name: `#${number}` }
    return (
      <IssueRow
        key={number}
        issue={issue}
        name={`#${number}`}
        line={author ? t`#${number} by ${author} · updated ${age}` : t`#${number} · updated ${age}`}
        isSelected={number === selected}
        pick={
          project
            ? {
                isPicked: isPicked(picking.picks, pick),
                isOnBoard: onBoard.has(url),
                isLocked,
                onPick: (isWanted) => picking.setPicks((picks) => withPick(picks, pick, isWanted))
              }
            : undefined
        }
        onSelect={() => setSelected(number)}
      />
    )
  }
  return (
    <div {...{ [ISSUES_PANEL]: '' }} className='flex min-h-0 flex-1 flex-col'>
      <IssuesToolbar
        search={search}
        filters={filters}
        labels={labels}
        isLoading={list.pages === null}
        onSearch={setSearch}
        onFilters={(patch) => setFilters((previous) => ({ ...previous, ...patch }))}
        onRefresh={handleRefresh}
      />
      <div className='flex min-h-0 flex-1'>
        <IssueList list={list} onRetry={handleRefresh}>
          {row}
        </IssueList>
        {selected !== null ? (
          <IssueDetail
            root={root}
            number={selected}
            canStart={project !== null}
            onBoard={onBoard}
            onStart={handleStart}
            onMakeJob={(issue) => project && makeJobOfIssue(issue, project.id)}
            onClose={() => setSelected(null)}
          />
        ) : null}
      </div>
      <PickBar picking={picking} place={root} isLocked={isLocked} onAdd={handleAdd} />
    </div>
  )
}
