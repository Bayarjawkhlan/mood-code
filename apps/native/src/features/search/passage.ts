import type { ChatItemView, ResultFor } from '@mood-code/protocol'

import { type ChatRow, chatRows } from '@/features/chat/utils'

// A part of a transcript that is read from the middle, oldest first. It stands apart from the live one on purpose.
export type Passage = { items: ChatItemView[]; hasOlder: boolean; hasNewer: boolean }

type Page = Pick<ResultFor<'getTranscript'>, 'items' | 'hasMore' | 'hasNewer'>

export const passageOf = ({ items, hasMore, hasNewer = false }: Page): Passage => ({
  items,
  hasOlder: hasMore,
  hasNewer
})

const without = (items: readonly ChatItemView[], known: readonly ChatItemView[]) => {
  const ids = new Set(known.map(({ id }) => id))
  return items.filter(({ id }) => !ids.has(id))
}

export const addOlder = (passage: Passage, page: Page): Passage => ({
  ...passage,
  items: [...without(page.items, passage.items), ...passage.items],
  hasOlder: page.hasMore
})

export const addNewer = (passage: Passage, page: Page): Passage => ({
  ...passage,
  items: [...passage.items, ...without(page.items, passage.items)],
  hasNewer: page.hasNewer ?? false
})

// Oldest first. Work is laid open, because what was found can be inside it.
export function passageRows(items: readonly ChatItemView[]): ChatRow[] {
  return chatRows(items.slice().reverse())
    .reverse()
    .flatMap((row) => (row.kind === 'work' ? row.rows : [row]))
}

export function rowHolds(row: ChatRow, itemId: string): boolean {
  switch (row.kind) {
    case 'item':
      return row.item.id === itemId
    case 'run':
      return row.items.some(({ id }) => id === itemId)
    case 'subagents':
      return row.members.some(({ id }) => id === itemId)
    case 'work':
      return row.rows.some((inner) => rowHolds(inner, itemId))
    case 'changes':
      return false
  }
}
