import type { ChatItem, Thread, ThreadParent, UserItem } from '@/features/workspace/types'
import type { AccountReason, ProviderReason, SubThreadWorkspace } from '@/lib/ipc'
import { DEFAULT_READ_MESSAGES, MAX_READ_CHARS, MAX_READ_MESSAGES } from './constants'

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const percentOr = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100 ? value : null

const parseProviderReason = (raw: unknown): ProviderReason | null => {
  if (!isRecord(raw)) return null
  switch (raw.kind) {
    case 'parent':
      return { kind: 'parent' }
    case 'otherProvidersAllowed':
      return { kind: 'otherProvidersAllowed' }
    case 'namedInPrompt':
      return typeof raw.word === 'string' ? { kind: 'namedInPrompt', word: raw.word } : null
    default:
      return null
  }
}

const parseAccountReason = (raw: unknown): AccountReason | null => {
  if (!isRecord(raw)) return null
  switch (raw.kind) {
    case 'onlyAccount':
      return { kind: 'onlyAccount' }
    case 'mostRoom':
      return { kind: 'mostRoom', fiveHourLeft: percentOr(raw.fiveHourLeft), weeklyLeft: percentOr(raw.weeklyLeft) }
    default:
      return null
  }
}

export const parseThreadParent = (raw: unknown): { parent?: ThreadParent } => {
  if (!isRecord(raw) || typeof raw.threadId !== 'string' || raw.threadId === '') return {}
  const depth = typeof raw.depth === 'number' && Number.isInteger(raw.depth) && raw.depth >= 1 ? raw.depth : 1
  const workspace: SubThreadWorkspace = raw.workspace === 'shared' ? 'shared' : 'own'
  const reason = isRecord(raw.reason) ? raw.reason : {}
  const provider = parseProviderReason(reason.provider) ?? { kind: 'parent' }
  const account = parseAccountReason(reason.account) ?? { kind: 'onlyAccount' }
  return {
    parent: {
      threadId: raw.threadId,
      depth,
      workspace,
      reason: { provider, account },
      ...(raw.waiting === true && { waiting: true })
    }
  }
}

type SubThreadState = 'working' | 'waiting' | 'done' | 'failed' | 'stopped' | 'new'

const subThreadState = (thread: Pick<Thread, 'turnStartedAt' | 'parent' | 'lastTurnStatus'>): SubThreadState => {
  if (thread.turnStartedAt !== null) return 'working'
  if (thread.parent?.waiting === true) return 'waiting'
  return thread.lastTurnStatus ?? 'new'
}

export const isBusy = (thread: Pick<Thread, 'turnStartedAt' | 'parent' | 'lastTurnStatus'>) => {
  const state = subThreadState(thread)
  return state === 'working' || state === 'waiting'
}

let busyCounts: { threads: ReadonlyArray<Thread>; counts: ReadonlyMap<string, number> } | null = null

// Every row of the rail asks on every reply token, so the count is made once per version of the list.
export const busySubThreads = (threads: ReadonlyArray<Thread>) => {
  if (busyCounts?.threads === threads) return busyCounts.counts
  const counts = new Map<string, number>()
  for (const thread of threads) {
    if (thread.parent && isBusy(thread))
      counts.set(thread.parent.threadId, (counts.get(thread.parent.threadId) ?? 0) + 1)
  }
  busyCounts = { threads, counts }
  return counts
}

export const childrenOf = (threads: ReadonlyArray<Thread>, parentId: string) =>
  threads.filter((thread) => thread.parent?.threadId === parentId)

// A sub-thread follows its parent when both are in the list; one whose parent is hidden stays at the top level.
export const nestSubThreads = (threads: ReadonlyArray<Thread>): Array<{ thread: Thread; depth: number }> => {
  const listed = new Set(threads.map((thread) => thread.id))
  const children = new Map<string, Array<Thread>>()
  for (const thread of threads) {
    const parentId = thread.parent?.threadId
    if (parentId === undefined || !listed.has(parentId) || parentId === thread.id) continue
    children.set(parentId, [...(children.get(parentId) ?? []), thread])
  }
  const nested = new Set([...children.values()].flat().map((thread) => thread.id))
  const rows: Array<{ thread: Thread; depth: number }> = []
  const seen = new Set<string>()
  const visit = (thread: Thread, depth: number) => {
    if (seen.has(thread.id)) return
    seen.add(thread.id)
    rows.push({ thread, depth })
    for (const child of children.get(thread.id) ?? []) visit(child, depth + 1)
  }
  for (const thread of threads) if (!nested.has(thread.id)) visit(thread, 0)
  for (const thread of threads) visit(thread, 0)
  return rows
}

// Waiting sub-threads start oldest first, as many as the cap leaves room for.
export const toStart = (children: ReadonlyArray<Thread>, maxRunning: number) => {
  const working = children.filter((child) => child.turnStartedAt !== null).length
  const room = Math.max(0, maxRunning - working)
  return children
    .filter((child) => child.parent?.waiting === true && child.turnStartedAt === null)
    .toSorted((a, b) => a.createdAt - b.createdAt)
    .slice(0, room)
}

// The user's own last prompt: Mood Code's wake turns and hand-offs do not count as the user naming a provider.
export const latestUserPrompt = (items: ReadonlyArray<ChatItem>) =>
  items.findLast((item): item is UserItem => item.kind === 'user' && item.wake !== true && item.handoff !== true)
    ?.text ?? ''

export const finalReply = (items: ReadonlyArray<ChatItem>) => {
  const lastPrompt = items.findLastIndex((item) => item.kind === 'user')
  const reply = items.slice(lastPrompt + 1).findLast((item) => item.kind === 'assistant' && item.text.trim() !== '')
  return reply?.kind === 'assistant' ? reply.text : null
}

export const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max)}\n[Cut at ${max} characters.]`

export const wakePrompt = (texts: ReadonlyArray<string>) =>
  `${texts.join('\n\n---\n\n')}\n\nUse thread_read for more of a sub-thread, or thread_send to give it a follow-up.`

// Counts only what this turn started, as the phone pill does for subagents.
export const turnChildCounts = (
  turnStartedAt: number | null,
  children: ReadonlyArray<Pick<Thread, 'createdAt' | 'turnStartedAt' | 'parent' | 'lastTurnStatus'>>
) => {
  if (turnStartedAt === null) return { running: 0, started: 0 }
  const started = children.filter((child) => child.createdAt >= turnStartedAt)
  return { running: started.filter(isBusy).length, started: started.length }
}

export const readCount = (raw: unknown) =>
  typeof raw === 'number' && Number.isInteger(raw)
    ? Math.min(MAX_READ_MESSAGES, Math.max(1, raw))
    : DEFAULT_READ_MESSAGES

export const lastMessages = (items: ReadonlyArray<ChatItem>, count: number) =>
  items
    .flatMap((item) => {
      switch (item.kind) {
        case 'user':
          return item.wake === true ? [] : [`[prompt]\n${clip(item.text, MAX_READ_CHARS)}`]
        case 'assistant':
          return item.text.trim() === '' ? [] : [`[reply]\n${clip(item.text, MAX_READ_CHARS)}`]
        case 'threadResult':
          return [`[sub-thread result]\n${clip(item.text, MAX_READ_CHARS)}`]
        case 'tool':
        case 'thinking':
        case 'subThread':
        case 'notice':
        case 'memory':
        case 'questions':
        case 'handoff':
          return []
      }
    })
    .slice(-count)

const STATE_TEXT: Record<SubThreadState, string> = {
  working: 'working',
  waiting: 'waiting for a free slot',
  done: 'idle, last turn finished',
  failed: 'idle, last turn failed',
  stopped: 'idle, last turn was stopped',
  new: 'not started'
}

export type ThreadLine = {
  thread: Pick<Thread, 'id' | 'title' | 'turnStartedAt' | 'parent' | 'lastTurnStatus'>
  account: string
  role: 'parent' | 'sub-thread'
}

export const threadLine = ({ thread, account, role }: ThreadLine) => {
  const workspace = thread.parent ? `, workspace ${thread.parent.workspace}` : ''
  return `- ${thread.id} "${thread.title}" (${role}): ${STATE_TEXT[subThreadState(thread)]}, on ${account}${workspace}`
}
