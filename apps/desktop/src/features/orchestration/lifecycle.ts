import type { Thread, ThreadParent, ThreadResultItem } from '@/features/workspace/types'
import { AUTO_CLOSE_MS, FAILURE_GRACE_MS } from './constants'
import { dependencyState, openQuestionsOf } from './states'
import { childrenOf, isActive } from './views'

type BlockedBy = NonNullable<ThreadParent['blockedBy']>

export type NextSteps = {
  start: Array<string>
  block: Array<{ id: string; blockedBy: BlockedBy }>
  // Marked as waiting or blocked, but the user already sent it a prompt.
  clear: Array<string>
  // Waiting under a parent that is gone, so nobody would ever get the result.
  cancel: Array<string>
  // The user removed its prompt, so it has nothing to start with.
  emptied: Array<string>
  recheckAt: number | null
}

const isGone = (parent: Thread | undefined) => !parent || parent.archivedAt !== null

// Waiting sub-threads start oldest first, once their dependencies completed and as the cap leaves room.
export const nextSteps = (threads: ReadonlyArray<Thread>, maxRunning: number, now: number): NextSteps => {
  const steps: NextSteps = { start: [], block: [], clear: [], cancel: [], emptied: [], recheckAt: null }
  const byId = new Map(threads.map((thread) => [thread.id, thread]))
  const ready = new Map<string, Array<Thread>>()
  for (const child of threads) {
    if (child.parent?.blockedBy && child.turnStartedAt !== null) steps.clear.push(child.id)
    if (!child.parent?.waiting) continue
    if (child.turnStartedAt !== null) {
      steps.clear.push(child.id)
      continue
    }
    if (isGone(byId.get(child.parent.threadId))) {
      steps.cancel.push(child.id)
      continue
    }
    if (child.queue.length === 0) {
      steps.emptied.push(child.id)
      continue
    }
    const dependencies = (child.parent.dependsOn ?? []).map((id) => {
      const dependency = byId.get(id)
      return { dependency, state: dependencyState(dependency, threads, now) }
    })
    const failed = dependencies.find(({ state }) => state === 'failed')
    if (failed) {
      const { dependency } = failed
      steps.block.push({
        id: child.id,
        blockedBy: dependency ? { title: dependency.title, reason: 'failed' } : { title: '', reason: 'deleted' }
      })
      continue
    }
    for (const { dependency } of dependencies) {
      if (dependency?.lastTurnStatus !== 'failed' || dependency.turnStartedAt !== null) continue
      const recheckAt = (dependency.lastTurnEndedAt ?? 0) + FAILURE_GRACE_MS
      if (recheckAt > now) steps.recheckAt = Math.min(steps.recheckAt ?? recheckAt, recheckAt)
    }
    if (dependencies.some(({ state }) => state === 'pending')) continue
    ready.set(child.parent.threadId, [...(ready.get(child.parent.threadId) ?? []), child])
  }
  for (const [parentId, children] of ready) {
    const working = childrenOf(threads, parentId).filter((child) => child.turnStartedAt !== null).length
    const first = children.toSorted((a, b) => a.createdAt - b.createdAt).slice(0, Math.max(0, maxRunning - working))
    steps.start.push(...first.map((child) => child.id))
  }
  return steps
}

// Only what holds a slot or waits for one: a sub-thread that waits for a phase is not in the way.
export const slotsTaken = (children: ReadonlyArray<Thread>) =>
  children.filter((child) => child.turnStartedAt !== null || (child.parent?.waiting && !child.parent.dependsOn)).length

// Itself first, then everything below it. Ids seen twice stop a damaged link from looping.
export const withDescendants = (threads: ReadonlyArray<Thread>, id: string): Array<Thread> => {
  const found = new Map<string, Thread>()
  const visit = (thread: Thread) => {
    if (found.has(thread.id)) return
    found.set(thread.id, thread)
    for (const child of childrenOf(threads, thread.id)) visit(child)
  }
  const root = threads.find((thread) => thread.id === id)
  if (root) visit(root)
  return [...found.values()]
}

export const liveChildren = (threads: ReadonlyArray<Thread>, parentId: string) =>
  childrenOf(threads, parentId).filter((child) => withDescendants(threads, child.id).some(isActive))

// Compares two moments, so a prompt the user sends later to a sub-thread of an archived parent is left alone.
export const orphanedNow = (threads: ReadonlyArray<Thread>, before: ReadonlyArray<Thread>): Array<string> => {
  const byId = new Map(threads.map((thread) => [thread.id, thread]))
  const left = new Set(
    before.filter((thread) => thread.archivedAt === null && isGone(byId.get(thread.id))).map((thread) => thread.id)
  )
  if (left.size === 0) return []
  return threads
    .filter((thread) => thread.parent && left.has(thread.parent.threadId))
    .filter((thread) => withDescendants(threads, thread.id).some(isActive))
    .map((thread) => thread.id)
}

export type AutoCloseContext = {
  hasOpenRequest: boolean
  // The last moment it was open in the focused split, or Mood Code started: the time counts from there.
  heldAt: number
}

// When a finished sub-thread closes by itself; null while anything keeps it open.
export const autoCloseAt = (
  thread: Thread,
  threads: ReadonlyArray<Thread>,
  { hasOpenRequest, heldAt }: AutoCloseContext
): number | null => {
  const { parent, lastTurnEndedAt } = thread
  if (!parent || parent.keepOpen || lastTurnEndedAt === null) return null
  if (thread.settledAt !== null || thread.archivedAt !== null || thread.pinnedAt !== null) return null
  if (hasOpenRequest || thread.queue.length > 0 || openQuestionsOf(threads, thread).length > 0) return null
  if (withDescendants(threads, thread.id).some(isActive)) return null
  // Settling hides a card or draft that waits for the user, and ending the process kills its own subagents.
  if (
    thread.items.some(
      (item) =>
        item.kind === 'handoff' ||
        ((item.kind === 'threadHandoff' || item.kind === 'automationProposal') && item.status === 'asking')
    )
  )
    return null
  if (thread.subThreads.some((sub) => sub.kind === 'subagent' && sub.status === 'running')) return null
  const result = threads
    .find((candidate) => candidate.id === parent.threadId)
    ?.items.findLast((item): item is ThreadResultItem => item.kind === 'threadResult' && item.threadId === thread.id)
  if (!result?.delivered || (result.at !== undefined && result.at < lastTurnEndedAt)) return null
  return Math.max(lastTurnEndedAt, result.deliveredAt ?? 0, heldAt) + AUTO_CLOSE_MS
}
