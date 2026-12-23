import { createContext, useContext, useState } from 'react'
import { useThreadFind } from './store'
import type { FindPart, TranscriptRow } from './types'

// A fork has the items of the thread it came from, ids and all, so a row also has to know which chat it is in.
export const FindChatContext = createContext<string | null>(null)

export const useFindTarget = () => {
  const chatId = useContext(FindChatContext)
  return useThreadFind((state) => (chatId === null ? undefined : state.targets[chatId]))
}

export const useRevealAt = (ids: ReadonlyArray<string>, part?: FindPart) => {
  const chatId = useContext(FindChatContext)
  return useThreadFind(({ targets }) => {
    const target = chatId === null ? undefined : targets[chatId]
    if (!target || target.query === '' || (part && target.part !== part)) return null
    return ids.includes(target.rowId) || ids.includes(target.itemId) ? target.at : null
  })
}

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
