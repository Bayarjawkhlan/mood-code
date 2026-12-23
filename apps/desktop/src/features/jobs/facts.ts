import type { ChatItem, Thread } from '@/features/workspace/types'
import type { JobFacts, JobSpent, JobWait } from './types'

type Turn = {
  sentAt: number | null
  durationMs: number | null
  tokens: number | null
  costUsd: number | null
  added: number
  removed: number
  paths: Set<string>
}

const turnsByItems = new WeakMap<ReadonlyArray<ChatItem>, Array<Turn>>()

// The board asks on every streamed token; only the thread that got one has new items.
const turnsOf = (items: ReadonlyArray<ChatItem>): Array<Turn> => {
  const known = turnsByItems.get(items)
  if (known) return known
  const turns: Array<Turn> = []
  for (const item of items) {
    if (item.kind === 'user') {
      turns.push({
        sentAt: item.sentAt ?? null,
        durationMs: item.turn?.durationMs ?? null,
        tokens: item.turn?.tokens ?? null,
        costUsd: item.turn?.costUsd ?? null,
        added: 0,
        removed: 0,
        paths: new Set()
      })
      continue
    }
    const turn = turns.at(-1)
    if (item.kind !== 'tool' || !turn) continue
    turn.added += item.added ?? 0
    turn.removed += item.removed ?? 0
    for (const edit of item.edits ?? []) turn.paths.add(edit.path)
  }
  turnsByItems.set(items, turns)
  return turns
}

type Span = { from: number; to: number }

// Sub-threads work beside each other and beside their parent, so their time is counted once.
export const coveredMs = (spans: ReadonlyArray<Span>) => {
  let total = 0
  let end = -Infinity
  for (const { from, to } of spans.toSorted((a, b) => a.from - b.from)) {
    if (to <= end) continue
    total += to - Math.max(from, end)
    end = to
  }
  return total
}

const withoutWaits = (spans: ReadonlyArray<Span>, waits: ReadonlyArray<JobWait>) =>
  waits.reduce<ReadonlyArray<Span>>(
    (left, { from, to }) =>
      left.flatMap((span) =>
        [
          { from: span.from, to: Math.min(span.to, from) },
          { from: Math.max(span.from, to ?? Infinity), to: span.to }
        ].filter((part) => part.to > part.from)
      ),
    spans
  )

const addKnown = (total: number | null, value: number | null) => (value === null ? total : (total ?? 0) + value)

export const editedFiles = (tree: ReadonlyArray<Thread>, since: number) => {
  const turns = tree
    .flatMap((thread) => turnsOf(thread.items))
    .filter((turn) => turn.sentAt === null || turn.sentAt >= since)
  return {
    added: turns.reduce((sum, turn) => sum + turn.added, 0),
    removed: turns.reduce((sum, turn) => sum + turn.removed, 0),
    files: [...new Set(turns.flatMap((turn) => [...turn.paths]))]
  }
}

export const jobFacts = (
  tree: ReadonlyArray<Thread>,
  { since, now, waits }: { since: number; now: number; waits: ReadonlyArray<JobWait> }
): JobFacts => {
  const facts: JobFacts = {
    added: 0,
    removed: 0,
    files: 0,
    tokens: null,
    costUsd: null,
    workedMs: 0
  }
  const paths = new Set<string>()
  const spans: Array<Span> = []
  for (const thread of tree) {
    for (const turn of turnsOf(thread.items)) {
      if (turn.sentAt !== null && turn.sentAt < since) continue
      facts.added += turn.added
      facts.removed += turn.removed
      facts.tokens = addKnown(facts.tokens, turn.tokens)
      facts.costUsd = addKnown(facts.costUsd, turn.costUsd)
      for (const path of turn.paths) paths.add(path)
      if (turn.sentAt !== null && turn.durationMs !== null)
        spans.push({ from: turn.sentAt, to: turn.sentAt + turn.durationMs })
    }
    if (thread.turnStartedAt !== null)
      spans.push({
        from: Math.max(since, thread.turnStartedAt),
        to: Math.max(now, thread.turnStartedAt)
      })
  }
  return { ...facts, files: paths.size, workedMs: coveredMs(withoutWaits(spans, waits)) }
}

// The time of a review is not the agent's, but its tokens and its cost are the job's.
export const withReviews = <Facts extends Pick<JobFacts, 'tokens' | 'costUsd'>>(
  facts: Facts,
  readers: ReadonlyArray<Pick<Thread, 'items'>>,
  before: Pick<JobSpent, 'tokens' | 'costUsd'> | null
): Facts => {
  const turns = readers.flatMap(({ items }) => turnsOf(items))
  return {
    ...facts,
    tokens: turns.reduce(
      (sum, turn) => addKnown(sum, turn.tokens),
      addKnown(facts.tokens, before && before.tokens > 0 ? before.tokens : null)
    ),
    costUsd: turns.reduce(
      (sum, turn) => addKnown(sum, turn.costUsd),
      addKnown(facts.costUsd, before && before.costUsd > 0 ? before.costUsd : null)
    )
  }
}

export type SpentTotal = Pick<JobFacts, 'workedMs' | 'tokens' | 'costUsd'>

// A turn that began before counts with its time from there on, and with all its tokens: nothing says when it used them.
export const spentIn = (
  jobs: ReadonlyArray<{ tree: ReadonlyArray<Thread>; waits: ReadonlyArray<JobWait> }>,
  { from, to }: Span
): SpentTotal => {
  const spent: SpentTotal = { workedMs: 0, tokens: null, costUsd: null }
  for (const { tree, waits } of jobs) {
    const spans: Array<Span> = []
    for (const thread of tree) {
      for (const { sentAt, durationMs, tokens, costUsd } of turnsOf(thread.items)) {
        if (sentAt === null || durationMs === null || sentAt + durationMs <= from) continue
        spans.push({ from: Math.max(from, sentAt), to: Math.min(to, sentAt + durationMs) })
        spent.tokens = addKnown(spent.tokens, tokens)
        spent.costUsd = addKnown(spent.costUsd, costUsd)
      }
      if (thread.turnStartedAt !== null) spans.push({ from: Math.max(from, thread.turnStartedAt), to })
    }
    spent.workedMs += coveredMs(withoutWaits(spans, waits).filter((span) => span.to > span.from))
  }
  return spent
}
