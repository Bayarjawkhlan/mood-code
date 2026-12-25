import type { InboxEntryView, InboxReason, InboxView, JobCard, ThreadSummary } from '@mood-code/protocol'

const INBOX_SECTIONS = ['needsYou', 'working', 'unread'] as const

export type InboxSection = (typeof INBOX_SECTIONS)[number]

export type InboxItem =
  | { type: 'section'; section: InboxSection; count: number }
  | { type: 'row'; section: InboxSection; reason: InboxReason; thread: ThreadSummary }
  | { type: 'job'; card: JobCard }

// An entry whose thread hasn't reached this phone yet is left out until it does; empty groups are left out.
// A job that needs the user stands for its thread, so the two do not ask for the same thing twice.
export function inboxItems(
  inbox: InboxView,
  threads: Record<string, ThreadSummary>,
  jobs: readonly JobCard[] = []
): InboxItem[] {
  const items: InboxItem[] = []
  const jobThreads = new Set(jobs.map((card) => card.threadId))
  for (const section of INBOX_SECTIONS) {
    const rows = inbox[section].flatMap((entry: InboxEntryView): InboxItem[] => {
      if (section === 'needsYou' && jobThreads.has(entry.threadId)) return []
      const thread = threads[entry.threadId]
      return thread ? [{ type: 'row', section, reason: entry.reason, thread }] : []
    })
    if (section === 'needsYou') rows.unshift(...jobs.map((card): InboxItem => ({ type: 'job', card })))
    if (rows.length === 0) continue
    items.push({ type: 'section', section, count: rows.length }, ...rows)
  }
  return items
}

export function badgeText(count: number) {
  if (count <= 0) return null
  return count > 99 ? '99+' : String(count)
}
