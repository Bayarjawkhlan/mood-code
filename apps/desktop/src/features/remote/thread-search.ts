import type { CommandOf, Outcome, ThreadHit, ThreadMatch, ThreadSummary } from '@mood-code/protocol'
import {
  DEFAULT_THREAD_HITS,
  MAX_MATCHES_PER_THREAD,
  MAX_THREAD_HITS,
  MAX_THREAD_SEARCH_CHARS
} from '@mood-code/protocol'
import { isUnlisted } from '@/features/bots/chats'
import { remoteKey } from '@/features/environments/mirror'
import { useEnvironments } from '@/features/environments/store'
import { relayToEnvironment } from '@/features/environments/utils'
import { isHiddenThread } from '@/features/workspace/order'
import { useWorkspace } from '@/features/workspace/store'
import type { ChatItem, Thread } from '@/features/workspace/types'
import { lastActivityAt } from '@/features/workspace/utils'
import { MATCH_AFTER_CHARS, MATCH_BEFORE_CHARS, THREAD_SEARCH_PAGE_MS, THREAD_SEARCH_SLICE_MS } from './constants'
import { isLocal } from './desktop'
import { failure, ok } from './lookup'
import { badClient, clientOf, searcherOf, searchersOf } from './searchers'
import type { Searcher } from './searchers'

// Titles come first, and each group has the newest thread first.
type Place = { group: 0 | 1; at: number; id: string }

export type SearchLimits = {
  limit: number
  pageMs: number
  // Lets the desktop breathe; false ends the search.
  pause: () => Promise<boolean>
  now: () => number
}

type FoundThread = { thread: Thread; isTitle: boolean; matches: Array<ThreadMatch>; more: boolean }

type Page = { found: Array<FoundThread>; next: string | null }

export const phraseOf = (query: string) => {
  const words = query.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return null
  const escaped = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`))
  return new RegExp(escaped.join(String.raw`\s+`), 'iu')
}

const comesAfter = (a: Place, b: Place) =>
  a.group !== b.group ? a.group > b.group : a.at !== b.at ? a.at < b.at : a.id > b.id

const cursorOf = ({ group, at, id }: Place) => JSON.stringify([group, at, id])

export const readCursor = (text: string): Place | null => {
  if (text.length > 300) return null
  try {
    const value: unknown = JSON.parse(text)
    if (!Array.isArray(value) || value.length !== 3) return null
    const [group, at, id] = value as Array<unknown>
    if ((group !== 0 && group !== 1) || typeof at !== 'number' || typeof id !== 'string') return null
    return { group, at, id }
  } catch {
    return null
  }
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ')

const textOf = (item: ChatItem) => {
  switch (item.kind) {
    case 'user':
      return { by: 'user' as const, text: item.text }
    case 'assistant':
    case 'threadResult':
      return { by: 'assistant' as const, text: item.text }
    default:
      return null
  }
}

const matchIn = (item: ChatItem, phrase: RegExp, subThreadId: string | null): ThreadMatch | null => {
  const read = textOf(item)
  const found = read && phrase.exec(read.text)
  if (!read || !found) return null
  const { by, text } = read
  const end = found.index + found[0].length
  const cut = Math.max(0, found.index - MATCH_BEFORE_CHARS)
  return {
    itemId: item.id,
    ...(subThreadId !== null && { subThreadId }),
    by,
    before: `${cut > 0 ? '…' : ''}${oneLine(text.slice(cut, found.index)).trimStart()}`,
    text: oneLine(found[0]),
    after: `${oneLine(text.slice(end, end + MATCH_AFTER_CHARS)).trimEnd()}${end + MATCH_AFTER_CHARS < text.length ? '…' : ''}`
  }
}

class Stopped extends Error {}

const sources = (thread: Thread) => [
  { subThreadId: null, items: thread.items },
  ...thread.subThreads.map((sub) => ({ subThreadId: sub.id, items: sub.items }))
]

export const searchPage = async (
  threads: ReadonlyArray<Thread>,
  phrase: RegExp,
  after: Place | null,
  { limit, pageMs, pause, now }: SearchLimits
): Promise<Page> => {
  const startedAt = now()
  let sliceAt = startedAt
  const breathe = async () => {
    if (now() - sliceAt < THREAD_SEARCH_SLICE_MS) return
    if (!(await pause())) throw new Stopped()
    sliceAt = now()
  }
  const places = threads
    .map((thread) => ({
      thread,
      place: { group: phrase.test(thread.title) ? 0 : 1, at: lastActivityAt(thread), id: thread.id } satisfies Place
    }))
    .filter(({ place }) => after === null || comesAfter(place, after))
    .toSorted((a, b) => (comesAfter(a.place, b.place) ? 1 : -1))
  const found: Array<FoundThread> = []
  for (const [index, { thread, place }] of places.entries()) {
    const matches: Array<ThreadMatch> = []
    // Only what is on this computer has its messages here.
    for (const { subThreadId, items } of isLocal(thread) ? sources(thread) : []) {
      for (let at = items.length - 1; at >= 0 && matches.length <= MAX_MATCHES_PER_THREAD; at--) {
        const item = items[at]
        const match = item ? matchIn(item, phrase, subThreadId) : null
        if (match) matches.push(match)
        await breathe()
      }
    }
    if (place.group === 0 || matches.length > 0) {
      found.push({
        thread,
        isTitle: place.group === 0,
        matches: matches.slice(0, MAX_MATCHES_PER_THREAD),
        more: matches.length > MAX_MATCHES_PER_THREAD
      })
    }
    const isLast = index === places.length - 1
    if (!isLast && (found.length >= limit || now() - startedAt >= pageMs)) return { found, next: cursorOf(place) }
  }
  return { found, next: null }
}

const current = searchersOf<symbol>()

export const stopThreadSearch = (deviceId: string) => {
  for (const searcher of current.of(deviceId)) current.delete(searcher)
}

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0))

type SummaryOf = (thread: Thread) => ThreadSummary

const relaySearch = async (
  environmentId: string,
  command: CommandOf<'searchThreads'>,
  searcher: Searcher,
  summaryOf: SummaryOf
): Promise<Outcome> => {
  if (!useEnvironments.getState().environments.some((environment) => environment.id === environmentId)) {
    return failure('notFound', 'That computer is not connected to this one.')
  }
  const { environmentId: _here, ...there } = command
  const outcome = await relayToEnvironment(environmentId, { ...there, client: clientOf(searcher) })
  if (outcome.status !== 'ok' || outcome.result.type !== 'searchThreads') return outcome
  const { threads } = useWorkspace.getState()
  const known = new Map(threads.map((thread) => [thread.id, thread]))
  // Its archived threads are not mirrored here, so a phone could not open them.
  const hits = outcome.result.hits.flatMap((hit): Array<ThreadHit> => {
    const thread = known.get(remoteKey(environmentId, hit.thread.id))
    return thread ? [{ ...hit, thread: summaryOf(thread) }] : []
  })
  return ok({ type: 'searchThreads', hits, nextCursor: outcome.result.nextCursor, environments: [] })
}

export const searchThreads = async (
  command: CommandOf<'searchThreads'>,
  deviceId: string,
  summaryOf: SummaryOf
): Promise<Outcome> => {
  const { query, cursor, limit, environmentId } = command
  if (query.length > MAX_THREAD_SEARCH_CHARS) {
    return failure('badRequest', `Search for at most ${MAX_THREAD_SEARCH_CHARS} characters.`)
  }
  const searcher = searcherOf(command, deviceId)
  if (!searcher) return badClient()
  const phrase = phraseOf(query)
  if (!phrase) return failure('badRequest', 'Say what to search for.')
  const after = cursor === undefined ? null : readCursor(cursor)
  if (cursor !== undefined && environmentId === undefined && !after) {
    return failure('staleCursor', 'Search again from the start.')
  }
  if (environmentId !== undefined) return relaySearch(environmentId, command, searcher, summaryOf)
  const token = Symbol(query)
  current.set(searcher, token)
  const threads = useWorkspace.getState().threads.filter((thread) => !isHiddenThread(thread) && !isUnlisted(thread))
  try {
    const { found, next } = await searchPage(threads, phrase, after, {
      limit: Math.min(Math.max(limit ?? DEFAULT_THREAD_HITS, 1), MAX_THREAD_HITS),
      pageMs: THREAD_SEARCH_PAGE_MS,
      pause: async () => {
        await nextTask()
        return current.get(searcher) === token
      },
      now: () => performance.now()
    })
    return ok({
      type: 'searchThreads',
      hits: found.map(({ thread, isTitle, matches, more }) => ({
        thread: summaryOf(thread),
        archived: thread.archivedAt !== null,
        titleMatch: isTitle,
        matches,
        more
      })),
      nextCursor: next,
      environments: useEnvironments
        .getState()
        .environments.filter((environment) => environment.status.state === 'connected')
        .map((environment) => ({ environmentId: environment.id, name: environment.name }))
    })
  } catch (error) {
    if (error instanceof Stopped) return failure('invalidState', 'A newer search took its place.')
    throw error
  } finally {
    if (current.get(searcher) === token) current.delete(searcher)
  }
}
