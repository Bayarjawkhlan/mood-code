import type { ChatItem, SubSession } from '@/features/workspace/types'
import type { ApprovalKind } from '@/lib/ipc'

export type PendingApproval = { requestId: string; kind: ApprovalKind; tool: string; detail: string }

// `dirs` may be granted to the agent; `withheld` are attached as paths only.
export type DirGrantRequest = { dirs: Array<string>; withheld: Array<string>; resolve: (granted: boolean) => void }

export type PromptRailItem = { id: string; prompt: string; reply: string | null }

export type RailView = { lit: Array<boolean>; current: number | null }

export type TranscriptRow =
  | { kind: 'item'; item: ChatItem; subSession: SubSession | undefined }
  | { kind: 'subagents'; id: string; subSessions: Array<SubSession> }
