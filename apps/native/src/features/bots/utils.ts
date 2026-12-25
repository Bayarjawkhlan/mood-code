import type {
  AccessLevel,
  BotBoardColumn,
  BotHomeView,
  BotItemView,
  BotTriggerView,
  BotWaitingView,
  ChatItemView,
  PromptRequestView,
  ThreadSummary
} from '@mood-code/protocol'

const COLUMNS: readonly BotBoardColumn[] = ['needsYou', 'working', 'waiting', 'planned', 'done']

const ACCESS_ORDER: readonly AccessLevel[] = ['supervised', 'autoEdits', 'auto', 'full']

const isSettled = (thread: ThreadSummary) => thread.status === 'settled' || thread.settledAt !== null

const isHome = (thread: ThreadSummary) => thread.bot?.role === 'chat' && thread.bot.isHome

// Looks have their own place on the page.
export function botThreads(threads: Record<string, ThreadSummary>, botId: string) {
  const mine = Object.values(threads)
    .filter((thread) => thread.bot?.botId === botId && thread.bot.role !== 'look')
    .sort((a, b) => Number(isHome(b)) - Number(isHome(a)) || b.lastActivityAt - a.lastActivityAt)
  return { active: mine.filter((thread) => !isSettled(thread)), settled: mine.filter(isSettled) }
}

export function homeChatOf(threads: Record<string, ThreadSummary>, botId: string) {
  return Object.values(threads).find((thread) => thread.bot?.botId === botId && isHome(thread))
}

export function boardColumns(board: readonly BotItemView[]) {
  return COLUMNS.map((column) => ({ column, items: board.filter((item) => item.column === column) })).filter(
    ({ items }) => items.length > 0
  )
}

export function splitTriggers(triggers: readonly BotTriggerView[]) {
  return {
    proposals: triggers.filter((trigger) => trigger.proposedBy !== null),
    triggers: triggers.filter((trigger) => trigger.proposedBy === null)
  }
}

export function isHomeEmpty(home: BotHomeView) {
  return (
    home.waiting.length + home.suggestions.length + home.board.length + home.triggers.length + home.doneOmitted === 0 &&
    home.lastLook === null &&
    home.channels.every((channel) => channel.state === 'off')
  )
}

export function lowerAccess(a: AccessLevel, b: AccessLevel) {
  return ACCESS_ORDER.indexOf(a) <= ACCESS_ORDER.indexOf(b) ? a : b
}

// A null request is the owner's own; a null access is one the phone could not read.
export type AskedFor = { request: PromptRequestView | null | 'unknown'; access: AccessLevel | null }

type Asking = {
  thread: ThreadSummary | undefined
  items: readonly ChatItemView[]
  access: AccessLevel | undefined
  waiting: readonly BotWaitingView[]
  // The approvals and questions on screen: an entry of the bot's page about an older one may name somebody else.
  open: readonly string[]
}

// What is not known is never taken for the owner's own.
export function askedFor({ thread, items, access, waiting, open }: Asking): AskedFor | null {
  if (!thread?.bot) return null
  const prompt = items.findLast((item) => item.kind === 'user')
  const entry = waiting.find(
    ({ threadId, approvals, questions }) =>
      threadId === thread.id && [...approvals, ...questions].some(({ requestId }) => open.includes(requestId))
  )
  const level = access ?? entry?.access ?? null
  if (prompt?.kind === 'user' && prompt.request) {
    const { request } = prompt
    return { request, access: level === null ? request.access : lowerAccess(level, request.access) }
  }
  if (entry && (prompt === undefined || entry.request !== null)) return { request: entry.request, access: entry.access }
  const { bot } = thread
  if (bot.role === 'worker' && bot.requester !== null) {
    const { source, requester } = bot
    return {
      request: {
        source,
        requester,
        trigger: null,
        reference: null,
        url: null,
        text: null,
        asker: null,
        access: level ?? 'supervised'
      },
      access: level
    }
  }
  return { request: prompt === undefined ? 'unknown' : null, access: level }
}

export function isOwnRequest(request: PromptRequestView | null) {
  return request === null || request.asker === 'owner'
}

export function webLink(url: string | null) {
  return url !== null && /^https?:\/\//i.test(url) ? url : null
}
