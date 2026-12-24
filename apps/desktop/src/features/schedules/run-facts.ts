import { finalReply } from '@/features/orchestration/views'
import type { Thread } from '@/features/workspace/types'
import { RESULT_MAX_CHARS } from './constants'
import { treeOf } from './engine'
import type { ScheduleRun } from './types'

export type RunFacts = Pick<ScheduleRun, 'result' | 'tokens' | 'costUsd' | 'files' | 'branch' | 'pullRequest'>

const sum = (values: ReadonlyArray<number | null | undefined>) => {
  const known = values.filter((value) => value != null)
  return known.length === 0 ? null : known.reduce((total, value) => total + value, 0)
}

// What History keeps of a run, read from its thread and the sub-threads it started. A thread that is continued run
// after run counts only what this run sent.
export const runFacts = (threads: ReadonlyArray<Thread>, rootId: string, startedAt: number): RunFacts => {
  const tree = treeOf(threads, rootId)
  const items = tree.flatMap((thread) => {
    const first = thread.items.findIndex((item) => item.kind === 'user' && (item.sentAt ?? startedAt) >= startedAt)
    return first === -1 ? [] : thread.items.slice(first)
  })
  const turns = items.flatMap((item) => (item.kind === 'user' && item.turn ? [item.turn] : []))
  const paths = items.flatMap((item) => (item.kind === 'tool' ? (item.edits ?? []).map((edit) => edit.path) : []))
  const [root] = tree
  const reply = root ? finalReply(root.items)?.trim() : undefined
  const pull = root?.pullRequests?.findLast((candidate) => candidate.linkedAt >= startedAt)
  return {
    result: reply ? (reply.length > RESULT_MAX_CHARS ? `${reply.slice(0, RESULT_MAX_CHARS)}…` : reply) : null,
    tokens: sum(turns.map((turn) => turn.tokens)),
    costUsd: sum(turns.map((turn) => turn.costUsd)),
    files: root ? new Set(paths).size : null,
    branch: root?.worktree?.branch ?? null,
    pullRequest: pull ? { number: pull.number, url: pull.url } : null
  }
}
