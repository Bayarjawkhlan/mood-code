import type { Thread } from '@/features/workspace/types'
import type { INBOX_SECTIONS } from './constants'

export type InboxSection = (typeof INBOX_SECTIONS)[number]

export type InboxReason = 'approval' | 'question' | 'failed' | 'running' | 'done'

export type InboxEntry = { thread: Thread; reason: InboxReason }

export type Inbox = Record<InboxSection, Array<InboxEntry>>

export type PendingByThread = Readonly<Record<string, ReadonlyArray<unknown> | undefined>>
