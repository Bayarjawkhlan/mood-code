import type { Thread } from '@/features/workspace/types'
import type { INBOX_SECTIONS } from './constants'

export type InboxSection = (typeof INBOX_SECTIONS)[number]

export type InboxReason = 'approval' | 'question' | 'failed' | 'job' | 'running' | 'done'

// The main threads of jobs that are not in Done. A quiet one is between two turns, which is no news.
export type JobThreads = ReadonlyMap<string, 'needsYou' | 'quiet'>

export type InboxEntry = { thread: Thread; reason: InboxReason }

export type Inbox = Record<InboxSection, Array<InboxEntry>>

export type PendingByThread = Readonly<Record<string, ReadonlyArray<unknown> | undefined>>

// `environmentId` null is This Mac.
export type InboxScope = { kind: 'everywhere' } | { kind: 'computer'; environmentId: string | null }

export type InboxSummary = { threads: number; projects: number; computers: number }

export type UpcomingRun = { scheduleId: string; name: string; folder: string | null; at: number }
