import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { useTranslate } from '@/lib/i18n'
import { placeOf, stepTarget } from './board'
import type { BoardColumn, DropTarget } from './board'
import { focusCard } from './board-dom'
import { useCarry } from './carry'
import { COLUMN_LABELS } from './constants'
import { useJobDialogs } from './dialogs'
import { useJobs } from './store'
import type { JobColumn } from './types'
import { dropJob } from './utils'

const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const

const isArrow = (key: string): key is (typeof ARROWS)[number] => (ARROWS as ReadonlyArray<string>).includes(key)

type CarryKeysOptions = { columns: ReadonlyArray<BoardColumn>; hintOf: (column: JobColumn) => string | null }

// Space picks a card up and drops it, the arrows move it or the focus, Escape puts it back. `spoken` is read out.
export const useCarryKeys = ({ columns, hintOf }: CarryKeysOptions) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const [spoken, setSpoken] = useState('')

  useEffect(() => () => useCarry.getState().end(), [])

  const say = (target: DropTarget) => {
    const column = translate(COLUMN_LABELS[target.column])
    const hint = hintOf(target.column)
    const jobs = columns.find((candidate) => candidate.column === target.column)?.groups.flatMap((group) => group.jobs)
    const before = jobs?.find(({ job }) => job.id === target.beforeId)?.job.title
    setSpoken([column, before === undefined ? null : t`before “${before}”`, hint].filter(Boolean).join(', '))
  }

  const moveFocus = (id: string, key: (typeof ARROWS)[number]) => {
    const lists = columns.map((column) => column.groups.flatMap((group) => group.jobs.map(({ job }) => job.id)))
    const at = lists.findIndex((ids) => ids.includes(id))
    const row = lists[at]?.indexOf(id) ?? 0
    if (key === 'ArrowUp' && row === 0 && at === 0) {
      document.querySelector<HTMLElement>('[data-quick-add]')?.focus()
      return
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const next = lists[at]?.[row + (key === 'ArrowDown' ? 1 : -1)]
      if (next) focusCard(next)
      return
    }
    // An empty column has nothing to stop at, so the focus goes on to the next one that does.
    const beside = key === 'ArrowRight' ? lists.slice(at + 1) : lists.slice(0, Math.max(0, at)).reverse()
    const ids = beside.find((candidates) => candidates.length > 0)
    const next = ids?.[Math.min(row, ids.length - 1)]
    if (next) focusCard(next)
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (!(event.target instanceof Element) || event.metaKey || event.ctrlKey || event.altKey) return
    const { carry, start, aim, end } = useCarry.getState()
    const id = event.target.closest<HTMLElement>('[data-job-card]')?.dataset.jobCard
    const isOnCard = event.target.matches('[data-job-button]')
    if (carry?.by === 'keys') {
      const { target, from, jobId } = carry
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape' || event.key === 'Tab') {
        end()
        setSpoken(t`Put back`)
        focusCard(jobId)
      } else if (event.key === ' ' || event.key === 'Enter') {
        end()
        dropJob(jobId, target ?? from)
        if (useJobDialogs.getState().ask === null) focusCard(jobId)
        setSpoken('')
      } else if (isArrow(event.key)) {
        const next = stepTarget(columns, jobId, target ?? from, event.key)
        aim(next.column === from.column && next.groupKey === null ? from : next)
        say(next)
        document
          .querySelector(`[data-board-column="${next.column}"]`)
          ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
      return
    }
    // The focus is on a column after its last card was deleted.
    const column = event.target.matches('[data-board-column]') ? event.target.getAttribute('data-board-column') : null
    if (column !== null && isArrow(event.key)) {
      event.preventDefault()
      const at = columns.findIndex((candidate) => candidate.column === column)
      const reach = event.key === 'ArrowLeft' ? columns.slice(0, at).reverse() : columns.slice(at)
      const next = reach.flatMap(({ groups }) => groups.flatMap(({ jobs }) => jobs))[0]
      if (next) focusCard(next.job.id)
      return
    }
    if (!id || !isOnCard) return
    if (event.key === ' ') {
      event.preventDefault()
      const from = placeOf(columns, id)
      const title = columns
        .flatMap(({ groups }) => groups)
        .flatMap(({ jobs }) => jobs)
        .find(({ job }) => job.id === id)?.job.title
      if (!from) return
      start({ jobId: id, by: 'keys', from, target: from, grip: { x: 0, y: 0, width: 0, dx: 0, dy: 0 } })
      setSpoken(t`Picked up “${title ?? ''}”. Arrow keys move it, Space drops it, Escape puts it back.`)
    } else if (isArrow(event.key)) {
      event.preventDefault()
      moveFocus(id, event.key)
    } else if (event.key === 'x' && useJobs.getState().views.get(id)?.column === 'pending') {
      event.preventDefault()
      useJobDialogs.getState().togglePicked(id)
    } else if (event.key === 'Escape' && useJobDialogs.getState().picked.size > 0) {
      event.preventDefault()
      useJobDialogs.getState().clearPicked()
    }
  }

  const handleFocus = (event: React.FocusEvent) => {
    const id = event.target.closest<HTMLElement>('[data-job-card]')?.dataset.jobCard
    if (id) useCarry.getState().setTabId(id)
  }

  return { spoken, handleKeyDown, handleFocus }
}
