import { useState } from 'react'
import { useThreadFind } from './store'
import type { FindPart, TranscriptRow } from './types'

// The number of the last jump when it went to words in one of these rows, so a fold tells a new jump from an old one.
export const useRevealAt = (ids: ReadonlyArray<string>, part?: FindPart) =>
  useThreadFind(({ target }) =>
    target &&
    target.query !== '' &&
    (ids.includes(target.rowId) || ids.includes(target.itemId)) &&
    (!part || target.part === part)
      ? target.at
      : null
  )

// A fold's own state that a jump sets once; after that the person can close it again.
export const useRevealable = <T>(initial: T, revealed: T, revealAt: number | null) => {
  const [value, setValue] = useState(initial)
  const [seen, setSeen] = useState<number | null>(null)

  if (revealAt !== null && revealAt !== seen) {
    setSeen(revealAt)
    setValue(revealed)
  }
  return [value, setValue] as const
}

export const rowItemIds = (row: TranscriptRow): Array<string> => {
  switch (row.kind) {
    case 'item':
      return [row.item.id]
    case 'run':
      return row.items.map((item) => item.id)
    case 'work':
      return row.rows.flatMap(rowItemIds)
    case 'subagents':
      return row.subThreads.map((sub) => sub.id)
    case 'childThreads':
      return row.threadIds
  }
}
