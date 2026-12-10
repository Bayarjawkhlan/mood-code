import type { ChatItemView } from '@mood-code/protocol'

// `newestFirst` is the inverted list's data; the current turn is everything before its newest prompt.
export function firstTurnSubagentIndex(newestFirst: readonly ChatItemView[]): number | null {
  let found: number | null = null
  for (const [index, item] of newestFirst.entries()) {
    if (item.kind === 'user') break
    if (item.kind === 'subThread' && item.subKind === 'subagent') found = index
  }
  return found
}
