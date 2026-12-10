import type { ChatItem, SubThread } from '@/features/workspace/types'
import type { ApprovalKind, QuestionPrompt } from '@/lib/ipc'

export type PendingApproval = { requestId: string; kind: ApprovalKind; tool: string; detail: string }

export type PendingQuestion = { requestId: string; questions: Array<QuestionPrompt> }

// `picked` holds option indexes; `text` is the own answer, which wins over them.
export type QuestionEntry = { picked: Array<number>; text: string }

export type QuestionsDraft = { index: number; entries: Array<QuestionEntry> }

// `dirs` may be granted to the agent; `withheld` are attached as paths only.
export type DirGrantRequest = { dirs: Array<string>; withheld: Array<string>; resolve: (granted: boolean) => void }

export type PromptRailItem = { id: string; prompt: string; reply: string | null }

export type RailView = { lit: Array<boolean>; current: number | null }

export type TranscriptRow =
  | { kind: 'item'; item: ChatItem; subThread: SubThread | undefined }
  | { kind: 'subagents'; id: string; subThreads: Array<SubThread> }

// `isStart` is Roll back to start: the item is the thread's first prompt.
export type RewindRequest = { threadId: string; itemId: string; isStart: boolean }
