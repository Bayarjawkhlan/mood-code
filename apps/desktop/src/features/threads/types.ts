import type { BotSource } from '@/features/bots/types'
import type { ChatItem, SubThread, ThinkingItem, ToolItem, UserItem } from '@/features/workspace/types'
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

// A `run` is the tool calls and thoughts between two messages; `work` is a finished turn folded under "Worked for…".
export type TranscriptRow =
  | { kind: 'item'; item: ChatItem; subThread: SubThread | undefined }
  | { kind: 'subagents'; id: string; subThreads: Array<SubThread> }
  | { kind: 'childThreads'; id: string; threadIds: Array<string> }
  | { kind: 'run'; id: string; items: Array<ToolItem | ThinkingItem> }
  | { kind: 'work'; id: string; durationMs: number | null; tools: Array<ToolItem>; rows: Array<TranscriptRow> }

// `number` and `prompt` are null for what came before the first prompt; `tools` are the turn's calls, folded or not.
export type LedgerTurn = {
  id: string
  number: number | null
  prompt: UserItem | null
  isRunning: boolean
  tools: Array<ToolItem>
  rows: Array<TranscriptRow>
}

// `isStart` is Roll back to start: the item is the thread's first prompt.
export type RewindRequest = { threadId: string; itemId: string; isStart: boolean }

export type FindScope = 'messages' | 'everything'

// `sent` is what the agent got for a request whose own words the thread shows.
export type FindPart = 'text' | 'sent' | 'output'

export type FindField = { part: FindPart; text: string; folded: string }

export type FindPlace =
  | {
      kind:
        | 'message'
        | 'reply'
        | 'thinking'
        | 'question'
        | 'notice'
        | 'memory'
        | 'handoff'
        | 'report'
        | 'automation'
        | 'subagent'
    }
  | { kind: 'tool'; name: string }

// `rowId` differs from `itemId` for a subagent, whose line in the group is the row.
export type FindMatch = {
  id: string
  index: number
  itemId: string
  rowId: string
  part: FindPart
  line: number
  // 0 for the words side by side, then higher the further apart they are.
  rank: number
  text: string
  place: FindPlace
  isHidden: boolean
}

export type FindResult = { matches: Array<FindMatch>; isCut: boolean }

export type MessageSender =
  | { kind: 'request'; source: BotSource; name: string | null }
  | { kind: 'thread'; name: string }
  | { kind: 'handoff'; name: string | null }
  | { kind: 'results' | 'automation' | 'bot' }

export type ThreadMessage = { item: UserItem; reply: string | null; sender: MessageSender | null; isMine: boolean }

// `text` is what was searched and `line` its line that matched; `at` tells two jumps to one place apart.
export type FindTarget = {
  chatId: string
  itemId: string
  rowId: string
  part: FindPart
  query: string
  text: string
  line: number
  at: number
}
