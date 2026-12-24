import { useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { isLinearOnBoard, useIssuesOnBoard } from '@/features/jobs/issues'
import { makeJobOfLinear } from '@/features/jobs/utils'
import type { ProjectId } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { LinearIssue } from '@/lib/ipc'
import { DEFAULT_LINEAR_FILTERS, ISSUES_PANEL, SEARCH_DEBOUNCE_MS } from '../constants'
import { isPicked, withPick } from '../picks'
import type { LinearFilters } from '../types'
import { useIssuePages } from '../use-issue-pages'
import type { Picking } from '../use-picking'
import { linearState, timeAgo } from '../utils'
import { IssueList } from './issue-list'
import { IssueRow } from './issue-row'
import { LinearDetail } from './linear-detail'
import { LinearToolbar } from './linear-toolbar'
import { PickBar } from './pick-bar'

type LinearIssuesProps = {
  teamId: string
  // Null until the team has one.
  projectId: ProjectId | null
  picking: Picking
  isLocked: boolean
  // Asks for the project of a team that was picked from and has none.
  question?: ReactNode
}

export const LinearIssues = ({ teamId, projectId, picking, isLocked, question }: LinearIssuesProps) => {
  const { t } = useLingui()
  const onBoard = useIssuesOnBoard()

  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<LinearFilters>(DEFAULT_LINEAR_FILTERS)
  const [selected, setSelected] = useState<LinearIssue | null>(null)

  const load = useCallback((after: string | null) => ipc.linearIssues({ ...filters, teamId, after }), [teamId, filters])
  const list = useIssuePages(load)

  useEffect(() => {
    const timer = setTimeout(
      () => setFilters((current) => (current.search === search ? current : { ...current, search })),
      SEARCH_DEBOUNCE_MS
    )
    return () => clearTimeout(timer)
  }, [search])

  const handleRefresh = () => setFilters((current) => ({ ...current }))

  const handleAdd = () => {
    const shown = list.pages?.status === 'ready' ? list.pages.issues.map(({ id }) => id) : []
    void picking.addAll(teamId, shown)
  }

  const row = (issue: LinearIssue, now: number) => {
    const { id, key, author, state } = issue
    const age = timeAgo(issue.updatedAt, now)
    const pick = { place: teamId, placeName: '', id, name: key }
    return (
      <IssueRow
        key={id}
        issue={{ ...issue, state: linearState(issue.stateType), comments: 0 }}
        name={key}
        line={author ? t`${key} by ${author} · ${state} · updated ${age}` : t`${key} · ${state} · updated ${age}`}
        isSelected={id === selected?.id}
        pick={{
          isPicked: isPicked(picking.picks, pick),
          isOnBoard: isLinearOnBoard(onBoard, issue),
          isLocked,
          onPick: (isWanted) => picking.setPicks((picks) => withPick(picks, pick, isWanted))
        }}
        onSelect={() => setSelected(issue)}
      />
    )
  }
  return (
    <div {...{ [ISSUES_PANEL]: '' }} className='flex min-h-0 flex-1 flex-col'>
      <LinearToolbar
        search={search}
        filters={filters}
        isLoading={list.pages === null}
        onSearch={setSearch}
        onFilters={(patch) => setFilters((previous) => ({ ...previous, ...patch }))}
        onRefresh={handleRefresh}
      />
      <div className='flex min-h-0 flex-1'>
        <IssueList list={list} onRetry={handleRefresh}>
          {row}
        </IssueList>
        {selected ? (
          <LinearDetail
            issue={selected}
            canMakeJob={projectId !== null}
            isOnBoard={isLinearOnBoard(onBoard, selected)}
            onMakeJob={(issue) => projectId !== null && makeJobOfLinear(issue, projectId)}
            onClose={() => setSelected(null)}
          />
        ) : null}
      </div>
      <PickBar picking={picking} place={teamId} isLocked={isLocked} question={question} onAdd={handleAdd} />
    </div>
  )
}
