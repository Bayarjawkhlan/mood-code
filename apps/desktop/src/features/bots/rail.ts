import type { BotOrder } from '@/features/sidebar/store'
import type { Thread, UserItem } from '@/features/workspace/types'
import type { Bot } from '@/lib/ipc'
import { activityAt, isLook } from './chats'

export type RowState = {
  // When anything of the bot last did something; when it was made for a bot nobody has used.
  at: number
  isUnread: boolean
  latest: Thread | null
}

export const rowState = (bot: Pick<Bot, 'id' | 'createdAt'>, threads: ReadonlyArray<Thread>): RowState => {
  const mine = threads.filter(
    (thread) => thread.bot?.botId === bot.id && thread.archivedAt === null && !isLook(thread) && thread.items.length > 0
  )
  const latest = mine.reduce<Thread | null>(
    (newest, thread) => (newest && activityAt(newest) >= activityAt(thread) ? newest : thread),
    null
  )
  return {
    at: latest ? activityAt(latest) : bot.createdAt,
    isUnread: mine.some((thread) => thread.unread),
    latest
  }
}

// The last words of the thread: the agent's own, or what it was asked while it has not answered yet.
export const lastWords = (thread: Pick<Thread, 'items'>) => {
  const item = thread.items.findLast(
    (candidate) => (candidate.kind === 'assistant' || candidate.kind === 'user') && candidate.text.trim() !== ''
  )
  if (item?.kind === 'assistant') return item.text
  return item?.kind === 'user' ? ((item satisfies UserItem).request?.text ?? item.text) : null
}

export const orderedBots = (
  bots: ReadonlyArray<Bot>,
  by: BotOrder,
  byHand: ReadonlyArray<string>,
  lastAt: (bot: Bot) => number
) => {
  const byName = (a: Bot, b: Bot) => a.name.localeCompare(b.name)
  if (by === 'name') return [...bots].sort(byName)
  if (by === 'recent') return [...bots].sort((a, b) => lastAt(b) - lastAt(a) || byName(a, b))
  // A bot made since then goes on top, where a new one is looked for.
  return [...bots].sort((a, b) => byHand.indexOf(a.id) - byHand.indexOf(b.id) || b.createdAt - a.createdAt)
}

export const matchesSearch = (bot: Pick<Bot, 'name' | 'handle'>, query: string) => {
  const wanted = query.trim().toLowerCase()
  return bot.name.toLowerCase().includes(wanted) || bot.handle.includes(wanted)
}
