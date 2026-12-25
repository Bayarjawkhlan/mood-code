import type { ChatItemView, Command, Event, ThreadSummary } from '@mood-code/protocol'
import type { RemoteProviders } from '@/features/environments/types'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import type { ChatItem, Project, SubThread, Thread } from '@/features/workspace/types'
import type { ProviderKindInfo } from '@/lib/ipc'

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
  // What each agent can do decides `ThreadSummary.actions`, and it loads after the threads.
  kinds: ReadonlyArray<ProviderKindInfo> | null
  // Looks and empty chats. Phones may know one from `listBotThreads` or `getThread` without watching it.
  unlisted: Set<string>
}

type WatcherEvent = { threadId: string; event: Event }

export type PublishInput = {
  threads: ReadonlyArray<Thread>
  approvals: Record<string, ReadonlyArray<PendingApproval>>
  questions: Record<string, ReadonlyArray<PendingQuestion>>
  kinds: ReadonlyArray<ProviderKindInfo>
  watched: ReadonlySet<string>
  now: number
}

export type PublishResult = { events: Array<Event>; forWatchers: Array<WatcherEvent>; next: Published }

export type DesktopCommand = Extract<
  Command,
  {
    type:
      | 'desktopSync'
      | 'desktopThread'
      | 'desktopSend'
      | 'desktopStart'
      | 'desktopSetChoice'
      | 'desktopAnswerQuestion'
      | 'desktopProjectAdd'
      | 'desktopMirror'
  }
>

export type DesktopPending = { approvals: ReadonlyArray<PendingApproval>; questions: ReadonlyArray<PendingQuestion> }

export type DesktopInput = {
  threads: ReadonlyArray<Thread>
  projects: ReadonlyArray<Project>
  approvals: Record<string, ReadonlyArray<PendingApproval>>
  questions: Record<string, ReadonlyArray<PendingQuestion>>
  providers: RemoteProviders
  watched: ReadonlySet<string>
}

export type DesktopPublished = {
  heads: Map<string, { thread: Thread; json: string }>
  items: Map<string, ReadonlyArray<ChatItem>>
  pending: Map<string, DesktopPending>
  projects: ReadonlyArray<Project>
  providers: string
}

export type ItemsChange = { items: Array<ChatItem>; removed: Array<string>; reset: boolean }
