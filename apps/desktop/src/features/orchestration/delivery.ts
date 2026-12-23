import { carriedRequest, lowerAccess } from '@/features/bots/caps'
import type {
  ChatItem,
  PromptRequest,
  Thread,
  ThreadAnswer,
  ThreadQuestionItem,
  UserItem
} from '@/features/workspace/types'
import { MAX_READ_CHARS } from './constants'
import { asData, clip, finalReply, wakePrompt } from './views'

const isWaitingToBeSent = (item: ChatItem) =>
  !('delivered' in item) || item.delivered
    ? false
    : item.kind === 'threadResult' || (item.answer === null && item.closed === undefined)

const questionText = ({ id, threadId, title, question, options }: ThreadQuestionItem) => {
  const choices = options.length === 0 ? '' : `\n\nOptions:\n${options.map((option) => `- ${option}`).join('\n')}`
  return `Sub-thread "${title}" (${threadId}) asks you a question:\n\n${asData(`${question}${choices}`)}\n\nAnswer with thread_reply, threadId ${threadId}, questionId ${id}. If only the user can know the answer, ask the user.`
}

export type Pending = { ids: Array<string>; texts: Array<string> }

export const pendingDelivery = (items: ReadonlyArray<ChatItem>): Pending => {
  const pending = items.filter(isWaitingToBeSent)
  return {
    ids: pending.map((item) => item.id),
    texts: pending.flatMap((item) => {
      if (item.kind === 'threadResult') return [item.text]
      return item.kind === 'threadQuestion' ? [questionText(item)] : []
    })
  }
}

export const markSent = (items: Array<ChatItem>, ids: ReadonlySet<string>, now: number): Array<ChatItem> =>
  items.map((item) => {
    if (!ids.has(item.id)) return item
    if (item.kind === 'threadResult') return { ...item, delivered: true, deliveredAt: now }
    return item.kind === 'threadQuestion' ? { ...item, delivered: true } : item
  })

export const markUnsent = (items: Array<ChatItem>, ids: ReadonlySet<string>): Array<ChatItem> =>
  items.map((item) => {
    if (!ids.has(item.id)) return item
    if (item.kind === 'threadQuestion') return { ...item, delivered: false }
    if (item.kind !== 'threadResult') return item
    const { deliveredAt: _sent, ...rest } = item
    return { ...rest, delivered: false }
  })

export const resultIdsOf = (items: ReadonlyArray<ChatItem>, threadIds: ReadonlySet<string>) =>
  items
    .filter((item) => item.kind === 'threadResult' && !item.delivered && threadIds.has(item.threadId))
    .map((item) => item.id)

// Whether a failed turn got far enough for its agent to have read the prompt.
export const wasRead = (items: ReadonlyArray<ChatItem>) => {
  const prompt = items.findLastIndex((item) => item.kind === 'user')
  return items
    .slice(prompt + 1)
    .some((item) => item.kind === 'assistant' || item.kind === 'tool' || item.kind === 'thinking')
}

export type Settled =
  | { kind: 'answered'; items: Array<ChatItem>; question: ThreadQuestionItem }
  // Somebody was first; the first answer stays.
  | { kind: 'already'; answer: ThreadAnswer }
  | { kind: 'closed' }
  | { kind: 'unknown' }

export const settleQuestion = (items: Array<ChatItem>, questionId: string, answer: ThreadAnswer): Settled => {
  const question = items.find(
    (item): item is ThreadQuestionItem => item.kind === 'threadQuestion' && item.id === questionId
  )
  if (!question) return { kind: 'unknown' }
  if (question.answer) return { kind: 'already', answer: question.answer }
  if (question.closed) return { kind: 'closed' }
  return {
    kind: 'answered',
    question,
    items: items.map((item) =>
      item.id === questionId && item.kind === 'threadQuestion' ? { ...item, answer, delivered: true } : item
    )
  }
}

export const closeQuestions = (items: Array<ChatItem>, threadId: string): Array<ChatItem> =>
  items.map((item) =>
    item.kind === 'threadQuestion' && item.threadId === threadId && item.answer === null && !item.closed
      ? { ...item, closed: true }
      : item
  )

// Results that wait go in front of the prompt the user sees; a slash command would stop being one.
export const withPending = (texts: ReadonlyArray<string>, prompt: string) =>
  texts.length === 0 || prompt.trimStart().startsWith('/') ? null : `${wakePrompt(texts)}\n\n---\n\n${prompt}`

// What the current or last turn was asked with. A wake turn carries the request it goes on with.
const turnRequest = (items: ReadonlyArray<ChatItem>) => {
  const last = items.findLast((item): item is UserItem => item.kind === 'user')
  if (last?.request || last?.wake !== true) return last?.request
  return items.findLast((item): item is UserItem => item.kind === 'user' && item.wake !== true)?.request
}

// The person or trigger behind a thread's current work; null when it was the owner.
export const requesterOf = (thread: Pick<Thread, 'bot' | 'items'>): string | null => {
  if (thread.bot?.role === 'worker' && thread.bot.requester !== null) return thread.bot.requester
  const request = turnRequest(thread.items)
  if (!request || request.asker === 'owner') return null
  return request.requester ?? request.trigger ?? 'someone else'
}

// What a thread passes on when it gives another one work: the request it works for, with that person's cap. Undefined
// when it works for the owner. A worker keeps the cap it was started with, whatever its own prompt says.
export const capOf = (thread: Pick<Thread, 'bot' | 'items' | 'choice'>): PromptRequest | undefined => {
  const request = turnRequest(thread.items)
  if (request?.access) return carriedRequest(request)
  if (thread.bot?.role !== 'worker' || thread.bot.requester === null) return undefined
  return {
    source: thread.bot.source,
    requestId: null,
    requester: thread.bot.requester,
    asker: null,
    access: thread.choice?.access ?? 'supervised',
    reference: null,
    url: null,
    text: null,
    trigger: null,
    reply: false
  }
}

export const strictest = (requests: ReadonlyArray<PromptRequest | undefined>) =>
  requests.reduce<PromptRequest | undefined>((lowest, request) => {
    if (!request?.access) return lowest
    if (!lowest?.access) return request
    return lowerAccess(lowest.access, request.access) === lowest.access ? lowest : request
  }, undefined)

export const phaseContext = (phases: ReadonlyArray<Pick<Thread, 'id' | 'title' | 'worktree' | 'report' | 'items'>>) =>
  phases
    .map(({ id, title, worktree, report, items }) => {
      const where = worktree?.path ? ` Its files are in ${worktree.path}, which you may read but not change.` : ''
      const said = [report?.summary, finalReply(items)]
        .filter((text) => text != null && text.trim() !== '')
        .join('\n\n')
      return `Sub-thread "${title}" (${id}) completed before you.${where}${said === '' ? '' : `\n${asData(clip(said, MAX_READ_CHARS))}`}`
    })
    .join('\n\n')

type HandoffParts = { from: string; goal: string; context: string; nextSteps: string; where: string | null }

export const handoffPrompt = ({ from, goal, context, nextSteps, where }: HandoffParts) =>
  [
    `[Handed off from "${from}". Another agent wrote this and the user agreed to it.]`,
    `Goal:\n${goal}`,
    `Context:\n${context}`,
    `Next steps:\n${nextSteps}`,
    ...(where === null ? [] : [`The work so far is in ${where}.`])
  ].join('\n\n')
