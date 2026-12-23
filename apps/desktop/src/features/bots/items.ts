import { isActive } from '@/features/orchestration/views'
import { isRunAsking } from '@/features/threads/asking'
import { sendPrompt } from '@/features/threads/utils'
import { newId } from '@/features/workspace/store'
import type { Thread, WorksFor } from '@/features/workspace/types'
import type { Bot } from '@/lib/ipc'
import { columnOf, handOverPrompt, isBoardFull, newItem, placeBefore, withComment } from './board'
import type { ItemPatch, Worker } from './board'
import { isFromOutside } from './caps'
import { chatAbout, ensureBotChat } from './chat-threads'
import { useBots } from './store'
import type { BoardItem } from './types'

const setItems = (botId: string, update: (items: Array<BoardItem>) => Array<BoardItem>) =>
  useBots.getState().setItems(update, botId)

const changeItem = (botId: string, itemId: string, change: (item: BoardItem) => BoardItem) =>
  setItems(botId, (items) => items.map((item) => (item.id === itemId && item.botId === botId ? change(item) : item)))

export const itemsOf = (botId: string) => useBots.getState().items.filter((item) => item.botId === botId)

export const findItem = (botId: string, itemId: string) => itemsOf(botId).find((item) => item.id === itemId)

// A worker whose thread was deleted no longer works on its item.
export const workerOf = (threads: ReadonlyArray<Thread>, threadId: string): (Worker & Thread) | null => {
  const thread = threads.find((candidate) => candidate.id === threadId)
  return thread ? { ...thread, isActive: isActive(thread), isAsking: isRunAsking(threads, threadId) } : null
}

export const itemColumn = (threads: ReadonlyArray<Thread>, item: BoardItem) =>
  columnOf(
    item,
    item.threadId === null ? null : (workerOf(threads, item.threadId) ?? { isActive: false, isAsking: false })
  )

type NewItem = Parameters<typeof newItem>[0]

// Null when the board is full.
export const addItem = (fields: NewItem) => {
  if (isBoardFull(useBots.getState().items, fields.botId)) return null
  const item = newItem(fields, newId(), Date.now())
  setItems(fields.botId, (items) => [item, ...items])
  return item
}

export const patchItem = (botId: string, itemId: string, patch: ItemPatch & Partial<BoardItem>) =>
  changeItem(botId, itemId, (item) => ({ ...item, ...patch, updatedAt: Date.now() }))

export const commentOn = (botId: string, itemId: string, by: 'owner' | 'bot', text: string) =>
  changeItem(botId, itemId, (item) => withComment(item, by, text, newId(), Date.now()))

// Gives what puts the item back where it was.
export const deleteItem = (botId: string, itemId: string) => {
  const before = useBots.getState().items
  const at = before.findIndex((item) => item.id === itemId)
  const item = before[at]
  const nextId = before.slice(at + 1).find((other) => other.botId === botId)?.id ?? null
  setItems(botId, (items) => items.filter((other) => other.id !== itemId))
  return () => {
    if (!item) return
    setItems(botId, (items) =>
      items.some((other) => other.id === itemId) ? items : placeBefore([...items, item], itemId, nextId)
    )
  }
}

export const moveItem = (botId: string, itemId: string, beforeId: string | null) =>
  setItems(botId, (items) => placeBefore(items, itemId, beforeId))

// Work goes on for whoever the item came from. What came from outside gets a chat of its own, away from what the owner
// said in the home chat.
export const handToBot = (bot: Bot, item: BoardItem) => {
  const turn: WorksFor = item.request ? { request: item.request } : { by: 'owner' }
  const threadId = isFromOutside(turn) ? chatAbout(bot, `item:${item.id}`, item.title) : ensureBotChat(bot)
  sendPrompt(threadId, { text: handOverPrompt(item), images: [], ...turn })
  patchItem(bot.id, item.id, { state: 'working' })
  return threadId
}

type WorkerLink = { itemId: string | null; title: string; asker: WorksFor }

// Work a bot starts shows on its board by itself. A full board leaves the worker without an item, which still shows
// among the workers.
export const linkWorker = (botId: string, threadId: string, { itemId, title, asker }: WorkerLink) => {
  const at = Date.now()
  if (itemId !== null) patchItem(botId, itemId, { threadId, state: 'working' })
  else addItem({ botId, title, by: 'bot', state: 'working', threadId, request: asker.request ?? null, updatedAt: at })
}
