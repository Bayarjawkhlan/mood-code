import { isActive } from '@/features/orchestration/views'
import type { Thread, TurnStatus } from '@/features/workspace/types'
import type { AfterOutcome } from '@/lib/ipc'
import { MAX_QUEUED_EVENTS, MAX_QUEUED_TIMES, RETRY_DELAYS_MS, RUNS_PER_HOUR } from './constants'
import type { AutomationTrigger, Overlap, RunStatus, RunTriggerKind } from './types'

// What automations and bot triggers share: when a run starts, waits or is dropped, how it ended and when it is tried
// again. Nothing here reads a store, so both sides pass in what they know.

const HOUR_MS = 60 * 60 * 1000

const EVENT_KINDS: ReadonlyArray<RunTriggerKind> = ['github', 'webCall', 'after']

export const isEventKind = (kind: RunTriggerKind) => EVENT_KINDS.includes(kind)

export type StartInput = {
  overlap: Overlap
  isGoing: boolean
  isEvent: boolean
  // Runs side by side must not share files.
  hasOwnWorktree: boolean
  waiting: { times: number; events: number }
  startedLastHour: number
}

export type StartDecision =
  | { type: 'start' }
  | { type: 'wait'; why: 'running' | 'hourlyLimit' }
  | { type: 'drop'; why: 'running' | 'queueFull' }

export const decideStart = (input: StartInput): StartDecision => {
  const { waiting } = input
  const isParallel = input.overlap === 'parallel' && input.hasOwnWorktree
  const isBlocked = !isParallel && input.isGoing
  const isBehind = waiting.times + waiting.events > 0 || input.startedLastHour >= RUNS_PER_HOUR
  if (isBlocked && input.overlap !== 'wait') return { type: 'drop', why: 'running' }
  const isFull = input.isEvent ? waiting.events >= MAX_QUEUED_EVENTS : waiting.times >= MAX_QUEUED_TIMES
  if (!isBlocked && !isBehind) return { type: 'start' }
  if (isFull) return { type: 'drop', why: 'queueFull' }
  return { type: 'wait', why: isBlocked ? 'running' : 'hourlyLimit' }
}

export const startedLastHour = (starts: ReadonlyArray<number>, now: number) =>
  starts.filter((at) => at > now - HOUR_MS && at <= now).length

// When the next run fits under the hourly limit again.
export const hourlyLimitEnds = (starts: ReadonlyArray<number>, now: number) => {
  const recent = starts.filter((at) => at > now - HOUR_MS && at <= now).sort((a, b) => a - b)
  const freeing = recent[recent.length - RUNS_PER_HOUR]
  return freeing === undefined ? null : freeing + HOUR_MS
}

export type RunEnd = {
  status: Extract<RunStatus, 'done' | 'failed' | 'timedOut' | 'stopped'>
  // A refused permission or a mistake in the settings would only happen again.
  isFinal: boolean
}

export const nextTryAt = (end: RunEnd, triesMade: number, retries: number, now: number) => {
  const isRetryable = (end.status === 'failed' || end.status === 'timedOut') && !end.isFinal
  const delay = RETRY_DELAYS_MS[triesMade - 1]
  return isRetryable && triesMade <= retries && delay !== undefined ? now + delay : null
}

// The thread and every sub-thread below it. The list grows while it is walked, so each found one is searched too.
export const treeOf = (threads: ReadonlyArray<Thread>, rootId: string) => {
  const tree = threads.filter((thread) => thread.id === rootId)
  const seen = new Set([rootId])
  for (const member of tree) {
    for (const child of threads) {
      if (child.parent?.threadId !== member.id || seen.has(child.id)) continue
      seen.add(child.id)
      tree.push(child)
    }
  }
  return tree
}

export type SettledState = { state: 'going' } | { state: 'gone' } | { state: 'settled'; status: TurnStatus }

// A run has ended only when its thread and every sub-thread under it are idle, nothing is queued, and no result is
// still on its way back.
export const settledState = (
  threads: ReadonlyArray<Thread>,
  threadId: string,
  hasMail: (threadId: string) => boolean
): SettledState => {
  const thread = threads.find((candidate) => candidate.id === threadId)
  if (!thread) return { state: 'gone' }
  if (thread.lastTurnStatus === null) return { state: 'going' }
  const tree = treeOf(threads, threadId)
  const isGoing = tree.some((member) => isActive(member) || hasMail(member.id))
  // A failed or stopped turn leaves its queue for the user, so only a good one means more is coming.
  const hasNext = thread.lastTurnStatus === 'done' && thread.queue.length > 0
  return isGoing || hasNext ? { state: 'going' } : { state: 'settled', status: thread.lastTurnStatus }
}

export const matchesOutcome = (outcome: AfterOutcome, status: RunStatus) => {
  switch (outcome) {
    case 'finished':
      return status === 'done' || status === 'failed' || status === 'timedOut' || status === 'stopped'
    case 'succeeded':
      return status === 'done'
    case 'failed':
      return status === 'failed' || status === 'timedOut'
  }
}

type Linked = { id: string; triggers: ReadonlyArray<Pick<AutomationTrigger, 'when'>> }

const sourcesOf = (schedule: Linked) =>
  schedule.triggers.flatMap((trigger) => (trigger.when.type === 'after' ? [trigger.when.scheduleId] : []))

// Whether the automation would, through the ones it starts after, start itself again.
export const isInLoop = (schedules: ReadonlyArray<Linked>, changed: Linked) => {
  const all = new Map(schedules.map((schedule) => [schedule.id, schedule]))
  all.set(changed.id, changed)
  const next = sourcesOf(changed)
  const seen = new Set<string>()
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    if (id === changed.id) return true
    if (seen.has(id)) continue
    seen.add(id)
    const schedule = all.get(id)
    if (schedule) next.push(...sourcesOf(schedule))
  }
  return false
}

// A one-time trigger that has fired is over; an automation with nothing else left has completed.
export const isCompleted = (triggers: ReadonlyArray<AutomationTrigger>) =>
  triggers.length > 0 && triggers.every(({ when, anchorAt }) => when.type === 'once' && when.at <= anchorAt)
