import type { ChatItem, Thread, ThreadParent, ThreadQuestionItem, UserItem } from '@/features/workspace/types'

export const T0 = 1_800_000_000_000

export const link = (patch: Partial<ThreadParent> = {}): ThreadParent => ({
  threadId: 'p',
  depth: 1,
  workspace: 'own',
  reason: { provider: { kind: 'parent' }, account: { kind: 'onlyAccount' } },
  ...patch
})

export const aThread = (id: string, patch: Partial<Thread> = {}): Thread => ({
  id,
  projectId: null,
  scratchPath: '/scratch',
  title: `Thread ${id}`,
  agent: 'claude',
  externalId: null,
  pendingStart: null,
  createdAt: T0,
  updatedAt: T0,
  settledAt: null,
  snoozedUntil: null,
  pinnedAt: null,
  archivedAt: null,
  turnStartedAt: null,
  lastTurnEndedAt: null,
  lastTurnDurationMs: null,
  lastTurnStatus: null,
  choice: null,
  queue: [],
  unread: false,
  items: [],
  subThreads: [],
  ...patch
})

export const aSub = (id: string, patch: Partial<Thread> = {}): Thread => aThread(id, { parent: link(), ...patch })

export const waitingSub = (id: string, patch: Partial<ThreadParent> = {}, createdAt = T0): Thread =>
  aSub(id, {
    createdAt,
    parent: link({ waiting: true, ...patch }),
    queue: [{ id: `q-${id}`, text: 'go', images: [], by: 'owner' }]
  })

export const aPrompt = (text: string, patch: Partial<UserItem> = {}): UserItem => ({
  id: `u-${text}`,
  kind: 'user',
  text,
  images: [],
  messageId: null,
  fileSnapshot: { kind: 'none' },
  ...patch
})

export const aReply = (text: string): ChatItem => ({ id: `a-${text}`, kind: 'assistant', text })

export const aQuestion = (
  id: string,
  threadId: string,
  patch: Partial<ThreadQuestionItem> = {}
): ThreadQuestionItem => ({
  id,
  kind: 'threadQuestion',
  threadId,
  title: `Thread ${threadId}`,
  question: 'Which port?',
  options: [],
  answer: null,
  delivered: false,
  ...patch
})

export const aResult = (
  threadId: string,
  patch: Partial<Extract<ChatItem, { kind: 'threadResult' }>> = {}
): ChatItem => ({
  id: `r-${threadId}`,
  kind: 'threadResult',
  threadId,
  title: `Thread ${threadId}`,
  text: `Result of ${threadId}`,
  delivered: false,
  ...patch
})
