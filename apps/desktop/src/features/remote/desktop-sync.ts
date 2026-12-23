import type { DesktopPending, Event } from '@mood-code/protocol'
import type { ModelChoice } from '@/features/models/types'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import type { ChatItem, Prompt, PromptImage, Thread } from '@/features/workspace/types'
import type { Access } from '@/lib/ipc'
import type { DesktopInput, DesktopPublished, ItemsChange, DesktopPending as Pending } from './types'

const NO_APPROVALS: ReadonlyArray<PendingApproval> = []
const NO_QUESTIONS: ReadonlyArray<PendingQuestion> = []

const encoder = new TextEncoder()

export const threadHead = (thread: Thread): Thread => ({
  ...thread,
  items: [],
  subThreads: thread.subThreads.map((sub) => ({ ...sub, items: [] }))
})

const sameList = <T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>) =>
  a === b || (a.length === b.length && a.every((value, index) => value === b[index]))

// Appends and in-place updates go as upserts, a cut tail as removed ids; anything else is a reset.
export const itemsChange = (previous: ReadonlyArray<ChatItem>, next: ReadonlyArray<ChatItem>): ItemsChange | null => {
  if (previous === next) return null
  let shared = 0
  while (shared < previous.length && shared < next.length && previous[shared]?.id === next[shared]?.id) shared++
  if (shared < previous.length && shared < next.length) return { items: [], removed: [], reset: true }
  const items = next.filter((item, index) => index >= shared || item !== previous[index])
  const removed = previous.slice(shared).map((item) => item.id)
  if (items.length === 0 && removed.length === 0) return null
  return { items, removed, reset: false }
}

const transcriptKey = (threadId: string, subThreadId: string | null) =>
  subThreadId === null ? threadId : `${threadId}/${subThreadId}`

const sources = (thread: Thread) => [
  { subThreadId: null, items: thread.items },
  ...thread.subThreads.map((sub) => ({ subThreadId: sub.id, items: sub.items }))
]

const pendingOf = (input: Pick<DesktopInput, 'approvals' | 'questions'>, threadId: string): Pending => ({
  approvals: input.approvals[threadId] ?? NO_APPROVALS,
  questions: input.questions[threadId] ?? NO_QUESTIONS
})

const pendingView = (threadId: string, pending: Pending): DesktopPending => ({
  threadId,
  approvals: [...pending.approvals],
  questions: [...pending.questions]
})

export const pendingList = (input: DesktopInput) =>
  input.threads
    .map((thread) => pendingView(thread.id, pendingOf(input, thread.id)))
    .filter((view) => view.approvals.length > 0 || view.questions.length > 0)

// Threads compare by identity first, so only threads that changed since the last tick are serialized again.
export const diffDesktop = (
  previous: DesktopPublished | null,
  input: DesktopInput
): { events: Array<Event>; next: DesktopPublished } => {
  const events: Array<Event> = []
  const next: DesktopPublished = {
    heads: new Map(),
    items: new Map(),
    pending: new Map(),
    projects: input.projects,
    providers: JSON.stringify(input.providers)
  }
  for (const thread of input.threads) {
    const before = previous?.heads.get(thread.id)
    if (before?.thread === thread) {
      next.heads.set(thread.id, before)
    } else {
      const head = threadHead(thread)
      const json = JSON.stringify(head)
      next.heads.set(thread.id, { thread, json })
      if (previous && before?.json !== json) events.push({ type: 'desktopThreadChanged', thread: head })
    }
    const pending = pendingOf(input, thread.id)
    const pendingBefore = previous?.pending.get(thread.id)
    if (pending.approvals.length > 0 || pending.questions.length > 0) next.pending.set(thread.id, pending)
    const pendingChanged = pendingBefore
      ? pendingBefore.approvals !== pending.approvals || pendingBefore.questions !== pending.questions
      : pending.approvals.length > 0 || pending.questions.length > 0
    if (previous && pendingChanged) {
      events.push({ type: 'desktopPending', pending: pendingView(thread.id, pending) })
    }
    if (!input.watched.has(thread.id)) continue
    for (const source of sources(thread)) {
      const key = transcriptKey(thread.id, source.subThreadId)
      next.items.set(key, source.items)
      const published = previous?.items.get(key)
      if (!published) continue
      const change = itemsChange(published, source.items)
      if (!change) continue
      events.push({
        type: 'desktopItems',
        threadId: thread.id,
        ...(source.subThreadId === null ? {} : { subThreadId: source.subThreadId }),
        ...change
      })
    }
  }
  if (previous) {
    for (const id of previous.heads.keys()) {
      if (!next.heads.has(id)) events.push({ type: 'desktopThreadRemoved', threadId: id })
    }
    if (!sameList(previous.projects, input.projects)) {
      events.push({ type: 'desktopProjects', projects: [...input.projects] })
    } else {
      next.projects = previous.projects
    }
    if (previous.providers !== next.providers) events.push({ type: 'desktopProviders', providers: input.providers })
  }
  return { events, next }
}

// A newly watched thread's transcript is taken as it is now, before the client reads it with desktopThread, so a
// change in between is sent again rather than lost; upserts are idempotent.
export const baselineWatched = (
  published: DesktopPublished,
  input: Pick<DesktopInput, 'threads' | 'watched'>
): DesktopPublished => {
  const items = new Map<string, ReadonlyArray<ChatItem>>()
  for (const thread of input.threads) {
    if (!input.watched.has(thread.id)) continue
    for (const source of sources(thread)) {
      const key = transcriptKey(thread.id, source.subThreadId)
      items.set(key, published.items.get(key) ?? source.items)
    }
  }
  return { ...published, items }
}

// Drops the oldest items until the thread fits in one frame; sub-thread transcripts always go whole.
export const fitThread = (thread: Thread, maxBytes: number): { thread: Thread; omitted: number } => {
  const sizes = thread.items.map((item) => encoder.encode(JSON.stringify(item)).length + 1)
  let total = encoder.encode(JSON.stringify({ ...thread, items: [] })).length + sizes.reduce((a, b) => a + b, 0)
  let omitted = 0
  while (total > maxBytes && omitted < sizes.length) {
    total -= sizes[omitted] ?? 0
    omitted++
  }
  return omitted === 0 ? { thread, omitted } : { thread: { ...thread, items: thread.items.slice(omitted) }, omitted }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isImage = (value: unknown): value is PromptImage =>
  isRecord(value) &&
  typeof value.name === 'string' &&
  typeof value.mediaType === 'string' &&
  typeof value.dataBase64 === 'string'

export const parsePrompt = (value: unknown): Prompt | null => {
  if (!isRecord(value) || typeof value.text !== 'string' || !Array.isArray(value.images)) return null
  const images = value.images.filter(isImage)
  if (images.length !== value.images.length) return null
  return {
    text: value.text,
    images: images.map(({ name, mediaType, dataBase64 }) => ({ name, mediaType, dataBase64 })),
    // Only the owner's own devices are paired.
    by: 'owner'
  }
}

const nullableString = (value: unknown) => value === null || typeof value === 'string'

// A record, so a new access level fails to compile here until it is listed.
const ACCESS_LEVELS: Record<Access, true> = { supervised: true, autoEdits: true, auto: true, full: true }

const isAccess = (value: string): value is Access => Object.hasOwn(ACCESS_LEVELS, value)

export const parseChoice = (value: unknown): ModelChoice | null => {
  if (!isRecord(value)) return null
  const access = typeof value.access === 'string' && isAccess(value.access) ? value.access : undefined
  if (
    typeof value.instanceId !== 'string' ||
    !nullableString(value.model) ||
    !nullableString(value.effort) ||
    typeof value.fast !== 'boolean' ||
    typeof value.ultracode !== 'boolean' ||
    access === undefined
  ) {
    return null
  }
  return {
    instanceId: value.instanceId,
    model: value.model,
    effort: value.effort,
    fast: value.fast,
    ultracode: value.ultracode,
    access
  }
}
