import type { ModelChoice } from '@/features/models/types'
import type { Repeat } from '@/lib/ipc'

import type { REPEAT_KINDS } from './constants'

export type RepeatKind = (typeof REPEAT_KINDS)[number]['id']

export type RunStatus = 'running' | 'done' | 'failed' | 'stopped' | 'skipped'

// Times are Unix ms. `sessionId` is null for a skipped run; `late` marks a run missed while the app was closed.
export type ScheduleRun = {
  id: string
  sessionId: string | null
  dueAt: number
  startedAt: number
  endedAt: number | null
  status: RunStatus
  late: boolean
  reason: string | null
}

export type Schedule = {
  id: string
  name: string
  description: string
  // An absolute folder; null runs each time in a fresh scratch folder.
  folder: string | null
  choice: ModelChoice
  repeat: Repeat
  enabled: boolean
  suggestImprovements: boolean
  // Due times at or before this are handled: set on create, resume, repeat change and every fire.
  anchorAt: number
  chatSessionId: string | null
  unread: boolean
  createdAt: number
  history: Array<ScheduleRun>
}

export type ScheduleDraft = Pick<Schedule, 'name' | 'description' | 'folder' | 'choice' | 'repeat'> & {
  instructions: string
}

export type DiffLine = { kind: 'same' | 'added' | 'removed'; text: string }
