import type { RunStatus } from '@/features/schedules/types'
import type { BOT_SECTIONS, BOT_SOURCES, BOT_TEMPLATES, CHAT_FILTERS, TRIGGER_KINDS, WORK_IN_KINDS } from './constants'

export type BotSource = (typeof BOT_SOURCES)[number]['id']

export type BotSection = (typeof BOT_SECTIONS)[number]['id']

export type BotTemplateId = (typeof BOT_TEMPLATES)[number]['id']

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
