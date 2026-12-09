import type { MessageDescriptor } from '@lingui/core'
import type { ModelChoice } from '@/features/models/types'
import type { Repeat } from '@/lib/ipc'
import type { REPEAT_KINDS, SCHEDULE_TABS } from './constants'

export type RepeatKind = (typeof REPEAT_KINDS)[number]['id']

export type RunStatus = 'running' | 'done' | 'failed' | 'stopped' | 'skipped'

// Times are Unix ms. `threadId` is null for a skipped run; `late` marks a run missed while the app was closed.
export type ScheduleRun = {
  id: string
  threadId: string | null
  dueAt: number
  startedAt: number
  endedAt: number | null
  status: RunStatus
  late: boolean
  reason: string | null
  // The environment the run was sent to; null is This Mac.
  environmentId: string | null
}

export type Schedule = {
  id: string
  name: string
  description: string
  // An absolute folder; null runs each time in a fresh scratch folder.
  folder: string | null
  // An environment id; null, or an environment since removed, runs on This Mac.
  runsOn: string | null
  choice: ModelChoice
  repeat: Repeat
  enabled: boolean
  suggestImprovements: boolean
  // Due times at or before this are handled: set on create, resume, repeat change and every fire.
  anchorAt: number
  // The hidden thread that wrote the pending proposal; deleted once the proposal is applied or discarded.
  improveThreadId: string | null
  unread: boolean
  createdAt: number
  history: Array<ScheduleRun>
}

export type ScheduleDraft = Pick<Schedule, 'name' | 'description' | 'folder' | 'runsOn' | 'choice' | 'repeat'> & {
  instructions: string
}

export type ScheduleTab = (typeof SCHEDULE_TABS)[number]['id']

export type SchedulesView = { scheduleId: string | null; tab: ScheduleTab; runId: string | null }

export type ScheduleTemplate = {
  id: string
  category: MessageDescriptor
  name: MessageDescriptor
  description: MessageDescriptor
  instructions: MessageDescriptor
  repeat: Repeat
}

export type DiffLine = { kind: 'same' | 'added' | 'removed'; text: string }
