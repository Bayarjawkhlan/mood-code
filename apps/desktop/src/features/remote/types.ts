import type { ChatItemView, Event, ThreadSummary } from '@mood-code/protocol'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import type { ChatItem, SubThread, Thread } from '@/features/workspace/types'

export type TranscriptKey = string

export type PublishedTranscript = {
  items: ReadonlyArray<ChatItem>
  views: ReadonlyArray<ChatItemView>
  // Sub-thread items render from the sub-thread itself, so their source changes without the item changing.
  subThreads: ReadonlyArray<SubThread>
}

export type Published = {
  threads: Map<string, { thread: Thread; summary: ThreadSummary; sentAt: number }>
  approvals: Map<string, ReadonlyArray<PendingApproval>>
  questions: Map<string, ReadonlyArray<PendingQuestion>>
  transcripts: Map<TranscriptKey, PublishedTranscript>
}

export type PublishInput = {
  threads: ReadonlyArray<Thread>
  approvals: Record<string, ReadonlyArray<PendingApproval>>
  questions: Record<string, ReadonlyArray<PendingQuestion>>
  watched: ReadonlySet<string>
  now: number
}

export type PublishResult = { events: Array<Event>; next: Published }
