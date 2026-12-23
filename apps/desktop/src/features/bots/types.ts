import type { MessageDescriptor } from '@lingui/core'
import type { RunStatus } from '@/features/schedules/types'
import type { FoundPackage, StarterTrigger } from '@/lib/ipc'
import type { BOT_SECTIONS, BOT_SOURCES, CHAT_FILTERS, TRIGGER_KINDS, WORK_IN_KINDS } from './constants'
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

export type CreateSource =
  | { kind: 'template'; templateId: string }
  | { kind: 'blank'; name: string }
  | { kind: 'package'; found: FoundPackage }

export type BotDialogState =
  | { kind: 'gallery' }
  | { kind: 'create'; source: CreateSource }
  | { kind: 'import' }
  | { kind: 'review'; found: FoundPackage }
  | { kind: 'export'; botId: string }

export type BotProjectPick = { project: { id: string; name: string; path: string } } | { refusal: string }

export type TriggerKind = (typeof TRIGGER_KINDS)[number]['id']

export type WorkInKind = (typeof WORK_IN_KINDS)[number]['id']

export type ChatFilter = (typeof CHAT_FILTERS)[number]['id']

// One time a trigger fired. Times are Unix ms; `threadId` is the chat or the worker it went to, null when skipped.
export type TriggerRun = {
  id: string
  botId: string
  triggerId: string
  threadId: string | null
  dueAt: number
  startedAt: number
  endedAt: number | null
  status: RunStatus
  late: boolean
  reason: string | null
}

// The trigger open in the Triggers section: an id, a new one being written, or none.
export type TriggerSelection = { kind: 'trigger'; id: string } | { kind: 'new' } | null
