import type {
  AccessLevel,
  BotBoardColumn,
  BotHomeView,
  BotItemView,
  BotTriggerView,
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

export type AskedFor = { request: PromptRequestView | null; access: AccessLevel }

// Null when it can't be told from what the phone has: the running prompt is older than the loaded part of the chat.
export function askedFor(
  thread: ThreadSummary | undefined,
  items: readonly ChatItemView[],
  access: AccessLevel | undefined
): AskedFor | null {
  if (!thread?.bot || access === undefined) return null
  const prompt = items.findLast((item) => item.kind === 'user')
  if (prompt?.kind !== 'user') return null
  if (prompt.request) return { request: prompt.request, access: lowerAccess(access, prompt.request.access) }
  const { bot } = thread
  if (bot.role !== 'worker' || bot.requester === null) return { request: null, access }
  const { source, requester } = bot
  return {
    request: { source, requester, trigger: null, reference: null, url: null, text: null, asker: null, access },
    access
  }
}

export function isOwnRequest(request: PromptRequestView | null) {
  return request === null || request.asker === 'owner'
}

export function webLink(url: string | null) {
  return url !== null && /^https?:\/\//i.test(url) ? url : null
}
