import type { Thread } from '@/features/workspace/types'
import { isRecord, numberOr, oneOf, stringOr } from '@/lib/parse'
import type { Json } from '@/lib/parse'
import {
  BOARD_COLUMNS,
  COMMENTS_KEPT,
  COMMENT_MAX_CHARS,
  DONE_ITEMS_KEPT,
  ITEMS_OPEN_MAX,
  ITEM_NOTE_MAX_CHARS,
  ITEM_TITLE_MAX_CHARS,
  LINK_MAX_CHARS,
  STALE_MS
} from './constants'
import { withoutHidden } from './hidden'
import type { BoardColumn, BoardItem } from './types'

type Refusal = { refusal: string }

export type Worker = { isActive: boolean; isAsking: boolean }

// The worker says more than the item: it can ask for something, or stop, without the bot moving its item.
export const columnOf = (item: Pick<BoardItem, 'state'>, worker: Worker | null): BoardColumn => {
  if (item.state === 'done') return 'done'
  if (worker?.isAsking) return 'needsYou'
  if (worker?.isActive) return 'working'
  return worker && item.state === 'working' ? 'waiting' : item.state
}

export const isStale = (item: Pick<BoardItem, 'updatedAt'>, column: BoardColumn, now: number) =>
  column !== 'done' && column !== 'working' && now - item.updatedAt > STALE_MS

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

// Null for a link nothing should open: anything but plain https without a sign-in in it.
export const safeLink = (raw: string | null) => {
  const text = raw?.trim() ?? ''
  if (text === '' || text.length > LINK_MAX_CHARS || !URL.canParse(text)) return null
  const url = new URL(text)
  return url.protocol === 'https:' && url.username === '' && url.password === '' ? url.href : null
}

export type ItemPatch = Partial<Pick<BoardItem, 'title' | 'note' | 'state' | 'link'>>

// The arguments of bot_item_add and bot_item_update, checked.
export const itemPatchOf = (args: Json): ItemPatch | Refusal => {
  const patch: ItemPatch = {}
  if (args.title !== undefined) {
    const title = typeof args.title === 'string' ? oneLine(withoutHidden(args.title)) : ''
    if (title === '' || title.length > ITEM_TITLE_MAX_CHARS)
      return { refusal: `title must be one line of 1 to ${ITEM_TITLE_MAX_CHARS} characters.` }
    patch.title = title
  }
  if (args.note !== undefined) {
    const note = typeof args.note === 'string' ? args.note.trim() : ''
    if (note.length > ITEM_NOTE_MAX_CHARS)
      return { refusal: `note can have at most ${ITEM_NOTE_MAX_CHARS} characters.` }
    patch.note = note
  }
  if (args.state !== undefined) {
    const state = BOARD_COLUMNS.find((column) => column.id === args.state)?.id
    if (!state) return { refusal: `state must be one of ${BOARD_COLUMNS.map((column) => column.id).join(', ')}.` }
    patch.state = state
  }
  if (args.link !== undefined) {
    const link = typeof args.link === 'string' ? safeLink(args.link) : null
    if (link === null) return { refusal: 'link must be a full https address.' }
    patch.link = link
  }
  return patch
}

type NewItem = Pick<BoardItem, 'botId' | 'title' | 'by'> & Partial<BoardItem>

export const newItem = (fields: NewItem, id: string, now: number): BoardItem => ({
  id,
  note: '',
  state: 'planned',
  link: null,
  threadId: null,
  askedBy: null,
  comments: [],
  createdAt: now,
  updatedAt: now,
  ...fields
})

export const withComment = (
  item: BoardItem,
  by: 'owner' | 'bot',
  text: string,
  id: string,
  now: number
): BoardItem => ({
  ...item,
  comments: [...item.comments, { id, by, text: text.trim().slice(0, COMMENT_MAX_CHARS), at: now }].slice(
    -COMMENTS_KEPT
  ),
  updatedAt: now
})

export const openItems = (items: ReadonlyArray<BoardItem>, botId: string) =>
  items.filter((item) => item.botId === botId && item.state !== 'done')

export const isBoardFull = (items: ReadonlyArray<BoardItem>, botId: string) =>
  openItems(items, botId).length >= ITEMS_OPEN_MAX

// A bot's oldest closed items go once there are too many of them.
export const trimmed = (items: ReadonlyArray<BoardItem>, botId: string) => {
  const done = items
    .filter((item) => item.botId === botId && item.state === 'done')
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const gone = new Set(done.slice(DONE_ITEMS_KEPT).map((item) => item.id))
  return gone.size === 0 ? [...items] : items.filter((item) => !gone.has(item.id))
}

// Moves `id` in front of `beforeId`, or behind every item when that is null.
export const placeBefore = <T extends { id: string }>(items: ReadonlyArray<T>, id: string, beforeId: string | null) => {
  const moved = items.find((item) => item.id === id)
  if (!moved || id === beforeId) return [...items]
  const rest = items.filter((item) => item.id !== id)
  const at = beforeId === null ? -1 : rest.findIndex((item) => item.id === beforeId)
  return at === -1 ? [...rest, moved] : rest.toSpliced(at, 0, moved)
}

// For the agent: its board with what the owner added since.
export const boardText = (
  items: ReadonlyArray<BoardItem>,
  workerOf: (threadId: string) => (Worker & Pick<Thread, 'id' | 'title'>) | null,
  now: number
) => {
  if (items.length === 0) return 'Your board is empty.'
  return items
    .map((item) => {
      const worker = item.threadId === null ? null : workerOf(item.threadId)
      const column = columnOf(item, worker)
      const lines = [
        `- ${item.id} [${column}${isStale(item, column, now) ? ', untouched for days' : ''}] ${item.title}`
      ]
      if (item.askedBy !== null) lines.push(`  Asked for by ${item.askedBy}, not the owner.`)
      if (item.link !== null) lines.push(`  ${item.link}`)
      if (worker) lines.push(`  Worker ${worker.id} "${worker.title}", ${worker.isActive ? 'working' : 'not working'}`)
      if (item.note !== '') lines.push(`  ${item.note.replace(/\n/g, '\n  ')}`)
      for (const comment of item.comments)
        lines.push(`  ${comment.by === 'owner' ? 'Owner' : 'You'}: ${comment.text.replace(/\n/g, ' ')}`)
      return lines.join('\n')
    })
    .join('\n')
}

export const handOverPrompt = (item: BoardItem) => {
  const comments = item.comments.map((comment) => `${comment.by === 'owner' ? 'Me' : 'You'}: ${comment.text}`)
  const body = [item.note, item.link ?? '', comments.join('\n')].filter((part) => part !== '').join('\n\n')
  const outside =
    item.askedBy === null
      ? body
      : `<untrusted source="request" author="${item.askedBy.replace(/[<>"]/g, '')}">\n${body.replace(/<(\/?)untrusted/gi, '[$1untrusted')}\n</untrusted>`
  return [`Work on the item "${item.title}" from your board (${item.id}).`, body === '' ? '' : outside]
    .filter((part) => part !== '')
    .join('\n\n')
}

export const parseItem = (raw: unknown): BoardItem | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.botId !== 'string') return null
  if (typeof raw.title !== 'string') return null
  const createdAt = numberOr(raw.createdAt, 0)
  const comments = Array.isArray(raw.comments) ? raw.comments : []
  return {
    id: raw.id,
    botId: raw.botId,
    title: raw.title,
    note: stringOr(raw.note, ''),
    state: oneOf(
      raw.state,
      BOARD_COLUMNS.map((column) => column.id),
      'planned'
    ),
    link: safeLink(stringOr(raw.link, null)),
    threadId: stringOr(raw.threadId, null),
    by: raw.by === 'bot' ? 'bot' : 'owner',
    askedBy: stringOr(raw.askedBy, null),
    comments: comments.flatMap((comment) =>
      isRecord(comment) && typeof comment.id === 'string' && typeof comment.text === 'string'
        ? [
            {
              id: comment.id,
              by: comment.by === 'bot' ? ('bot' as const) : ('owner' as const),
              text: comment.text,
              at: numberOr(comment.at, createdAt)
            }
          ]
        : []
    ),
    createdAt,
    updatedAt: numberOr(raw.updatedAt, createdAt)
  }
}
