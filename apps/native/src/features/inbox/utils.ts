import type { InboxEntryView, InboxReason, InboxView, JobCard, ThreadSummary } from '@mood-code/protocol'

import { needsYou } from '@/features/jobs/board'

const INBOX_SECTIONS = ['needsYou', 'working', 'unread'] as const

export type InboxSection = (typeof INBOX_SECTIONS)[number]

export type InboxItem =
  | { type: 'section'; section: InboxSection; count: number }
  | { type: 'row'; section: InboxSection; reason: InboxReason; thread: ThreadSummary }
  | { type: 'job'; card: JobCard }

// A desktop from before `jobs` names none, so the cards say which jobs need the user.
function withJobs(
  inbox: InboxView,
  cards: Record<string, JobCard>,
  isAskedInThread: (card: JobCard) => boolean
): InboxView {
  const asking = needsYou(cards).filter((card) => !isAskedInThread(card))
  const byThread = new Map(asking.flatMap(({ id, threadId }) => (threadId === null ? [] : [[threadId, id] as const])))
  const entries = inbox.needsYou.map((entry) => ({ ...entry, jobId: byThread.get(entry.threadId) }))
  const placed = new Set(entries.map(({ jobId }) => jobId))
  return { ...inbox, needsYou: entries, jobs: asking.map(({ id }) => id).filter((id) => !placed.has(id)) }
}

// An entry whose thread or job hasn't reached this phone yet is left out until it does; empty groups are left out.
// The desktop says which jobs need the user. A job stands for its thread, unless the thread itself asks.
export function inboxItems(
  inbox: InboxView,
  threads: Record<string, ThreadSummary>,
  cards: Record<string, JobCard> = {},
  isAskedInThread: (card: JobCard) => boolean = () => false
): InboxItem[] {
  const { needsYou: waiting, jobs } = inbox
  if (jobs === undefined && waiting.every(({ jobId }) => jobId === undefined))
    return inboxItems(withJobs(inbox, cards, isAskedInThread), threads, cards, isAskedInThread)
  const jobRow = (id: string | undefined): InboxItem[] => {
    const card = id === undefined ? undefined : cards[id]
    return card ? [{ type: 'job', card }] : []
  }
  return INBOX_SECTIONS.flatMap((section): InboxItem[] => {
    const rows = inbox[section].flatMap((entry: InboxEntryView): InboxItem[] => {
      const [row] = jobRow(entry.jobId)
      if (row?.type === 'job' && !isAskedInThread(row.card)) return [row]
      const thread = threads[entry.threadId]
      return thread ? [{ type: 'row', section, reason: entry.reason, thread }] : []
    })
    const sorted =
      section === 'needsYou'
        ? [...(jobs ?? []).flatMap(jobRow), ...rows.sort((a, b) => Number(b.type === 'job') - Number(a.type === 'job'))]
        : rows
    return sorted.length === 0 ? [] : [{ type: 'section', section, count: sorted.length }, ...sorted]
  })
}

export function badgeText(count: number) {
  if (count <= 0) return null
  return count > 99 ? '99+' : String(count)
}
