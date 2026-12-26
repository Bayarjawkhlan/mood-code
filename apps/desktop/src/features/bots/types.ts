import type { MessageDescriptor } from '@lingui/core'
import type { RunStatus } from '@/features/schedules/types'
import type { PromptRequest } from '@/features/workspace/types'
import type {
  ChannelRequest,
  ConnectionService,
  FoundPackage,
  Repeat,
  StarterTrigger,
  TriggerDraft,
  TriggerWhen
} from '@/lib/ipc'
import type { BOARD_COLUMNS, BOT_SECTIONS, BOT_SOURCES, CHAT_FILTERS, TRIGGER_KINDS, WORK_IN_KINDS } from './constants'
import type { DrawnFace } from './faces'
import type { CONNECTORS, TEMPLATE_CATEGORIES } from './templates/constants'
import type { SkillName } from './templates/skills'

export type BotSource = (typeof BOT_SOURCES)[number]['id']

export type BotSection = (typeof BOT_SECTIONS)[number]['id']

export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number]['id']

export type Connector = (typeof CONNECTORS)[number]['id']

// What people read is translated; `rules`, `kickoff`, the skills and the trigger prompts go to the agent and stay
// English.
export type BotTemplate = {
  id: string
  category: TemplateCategory
  name: MessageDescriptor
  line: MessageDescriptor
  firstChat: MessageDescriptor
  face: DrawnFace
  purpose: MessageDescriptor
  watches: MessageDescriptor
  does: MessageDescriptor
  reports: MessageDescriptor
  rules: ReadonlyArray<string>
  kickoff: string
  skills: ReadonlyArray<SkillName>
  triggers: ReadonlyArray<Omit<StarterTrigger, 'name'> & { name: MessageDescriptor }>
  connectors: ReadonlyArray<Connector>
  alsoUses?: ReadonlyArray<Connector>
  setupNote?: MessageDescriptor
  example: readonly [MessageDescriptor, MessageDescriptor]
}

export type ConnectorState = 'ready' | 'missing' | 'checking'

// The dialog a bot from outside was opened in, where Back leads.
export type PackageFrom = 'import' | 'gallery'

export type CreateSource =
  | { kind: 'template'; templateId: string }
  | { kind: 'blank'; name: string }
  | { kind: 'package'; found: FoundPackage; from: PackageFrom }

export type BotDialogState =
  | { kind: 'gallery' }
  | { kind: 'create'; source: CreateSource }
  | { kind: 'import' }
  | { kind: 'review'; found: FoundPackage; from: PackageFrom }
  | { kind: 'export'; botId: string }

export type BotProjectPick = { project: { id: string; name: string; path: string } } | { refusal: string }

export type TriggerKind = (typeof TRIGGER_KINDS)[number]['id']

export type WorkInKind = (typeof WORK_IN_KINDS)[number]['id']

export type ChatFilter = (typeof CHAT_FILTERS)[number]['id']

// One time a trigger fired. Times are Unix ms; `threadId` is the chat or the worker it went to, null until it is sent.
export type TriggerRun = {
  id: string
  botId: string
  triggerId: string
  threadId: string | null
  kind: 'schedule' | 'github' | ConnectionService | 'test'
  dueAt: number
  startedAt: number
  endedAt: number | null
  status: RunStatus
  late: boolean
  reason: string | null
  // The event behind it, kept until it ends so that a retry or a restart can send it again.
  request: ChannelRequest | null
  requestId: string | null
  detail: string | null
  url: string | null
  failedTries: number
  retryAt: number | null
  isStuck: boolean
  costUsd: number | null
  tokens: number | null
}

// The trigger open in the Triggers section: an id, a new one being written, maybe from a starter, or none.
export type TriggerSelection =
  | { kind: 'trigger'; id: string }
  | { kind: 'new'; starter?: StarterTrigger; draftKey?: string }
  | null

// `when` as the form holds it: every kind, so switching between them loses none.
export type TriggerForm = Omit<TriggerDraft, 'when' | 'pullRequestsIn'> & {
  whenKind: TriggerWhen['type']
  repeat: Repeat
  github: Extract<TriggerWhen, { type: 'github' }>
  linear: Extract<TriggerWhen, { type: 'linear' }>
  slack: Extract<TriggerWhen, { type: 'slack' }>
}

// What was typed into one of a bot's files and not saved. `base` is the file as it was then.
export type FileDraft = { base: string; text: string }

export type BoardColumn = (typeof BOARD_COLUMNS)[number]['id']

type BoardComment = { id: string; by: 'owner' | 'bot'; text: string; at: number }

// `request` is who the bot worked for when it wrote the item, with their access, and null for the owner. It stays with
// the item, so work on it later runs for them too.
export type BoardItem = {
  id: string
  botId: string
  title: string
  note: string
  state: BoardColumn
  link: string | null
  threadId: string | null
  by: 'owner' | 'bot'
  request: PromptRequest | null
  comments: Array<BoardComment>
  createdAt: number
  updatedAt: number
}

export type Suggestion = {
  id: string
  title: string
  why: string
  ask: string
  link: string | null
  at: number
  lookId: string
  state: 'open' | 'started' | 'dismissed'
  // The chat a phone was given for it.
  chatId?: string
}

type LookStatus = 'running' | 'done' | 'skipped' | 'failed' | 'stopped'

// `why` says why it was skipped or stopped; `key` is what the bot's places looked like then.
export type Look = {
  id: string
  at: number
  endedAt: number | null
  status: LookStatus
  why: 'unchanged' | 'usage' | 'agent' | 'time' | null
  key: string
  threadId: string | null
  costUsd: number | null
  tokens: number | null
}
