import type { MessageDescriptor } from '@lingui/core'
import type { ModelChoice } from '@/features/models/types'
import type { AfterRun, AutomationWhen, AutomationWorkspace, Missed } from '@/lib/ipc'
import type { OUTCOME_FILTERS, REPEAT_KINDS, SCHEDULE_SORTS, SCHEDULE_TABS, TEMPLATE_GROUPS } from './constants'

export type RepeatKind = (typeof REPEAT_KINDS)[number]['id']

// `queued` waits for its turn or for its next try; `timedOut` ran over the automation's time limit.
export type RunStatus = 'queued' | 'running' | 'done' | 'failed' | 'stopped' | 'skipped' | 'timedOut'

export type RunTriggerKind = 'manual' | 'test' | 'again' | AutomationWhen['type']

// `detail` is one line about what fired it, such as a pull request's title.
export type RunTrigger = {
  kind: RunTriggerKind
  triggerId: string | null
  detail: string | null
  url: string | null
}

export type FailedTry = { threadId: string | null; endedAt: number; reason: string | null }

type RunPullRequest = { number: number; url: string }

// Times are Unix ms. `threadId` is null for a run that never started; `late` marks a run missed while the app was closed.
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
  trigger: RunTrigger
  // The event in the app's automations file that the prompt is filled from.
  eventId: string | null
  after: AfterRun | null
  // The tries before this one, oldest first.
  failedTries: Array<FailedTry>
  retryAt: number | null
  result: string | null
  tokens: number | null
  costUsd: number | null
  files: number | null
  branch: string | null
  pullRequest: RunPullRequest | null
}

// Due times and events at or before `anchorAt` (Unix ms) are handled or came before the trigger was on.
export type AutomationTrigger = { id: string; anchorAt: number; when: AutomationWhen }

export type Overlap = 'skip' | 'wait' | 'parallel'

type TellMe = 'every' | 'problems' | 'never'

type PreCheck = { command: string; timeoutSecs: number }

export type Schedule = {
  id: string
  name: string
  description: string
  // An absolute folder; null runs each time in a fresh scratch folder.
  folder: string | null
  workspace: AutomationWorkspace
  // An environment id; null, or an environment since removed, runs on This Mac.
  runsOn: string | null
  choice: ModelChoice
  // Empty means it only runs by hand.
  triggers: Array<AutomationTrigger>
  enabled: boolean
  // Why the app paused it by itself; cleared when the owner resumes or saves it.
  problem: string | null
  missed: Missed
  overlap: Overlap
  check: PreCheck | null
  retries: number
  timeLimitMinutes: number | null
  session: 'fresh' | 'continue'
  ifAsked: 'wait' | 'refuse'
  tell: TellMe
  suggestImprovements: boolean
  // The hidden thread that wrote the pending proposal; deleted once the proposal is applied or discarded.
  improveThreadId: string | null
  unread: boolean
  createdAt: number
  history: Array<ScheduleRun>
}

export type ScheduleSettings = Pick<
  Schedule,
  | 'name'
  | 'description'
  | 'folder'
  | 'workspace'
  | 'runsOn'
  | 'choice'
  | 'missed'
  | 'overlap'
  | 'check'
  | 'retries'
  | 'timeLimitMinutes'
  | 'session'
  | 'ifAsked'
  | 'tell'
>

export type DraftTrigger = { id: string; when: AutomationWhen }

export type ScheduleDraft = ScheduleSettings & { triggers: Array<DraftTrigger>; instructions: string }

export type ScheduleTab = (typeof SCHEDULE_TABS)[number]['id']

export type SchedulesView = { scheduleId: string | null; tab: ScheduleTab; runId: string | null }

type TemplateGroup = (typeof TEMPLATE_GROUPS)[number]['id']

export type ScheduleTemplate = {
  id: string
  group: TemplateGroup
  name: MessageDescriptor
  description: MessageDescriptor
  instructions: MessageDescriptor
  triggers: ReadonlyArray<AutomationWhen>
  // `none` needs no project; the others ask for one.
  workspace: AutomationWorkspace
  settings?: Partial<Pick<Schedule, 'check' | 'retries' | 'timeLimitMinutes' | 'overlap' | 'tell'>>
}

// A template with its texts in the shown language, or one of a plugin, which has only its own.
export type FilledTemplate = {
  name: string
  description: string
  instructions: string
  triggers: ReadonlyArray<AutomationWhen>
  workspace: AutomationWorkspace
  settings?: ScheduleTemplate['settings']
}

export type ScheduleSort = (typeof SCHEDULE_SORTS)[number]['id']

export type OutcomeFilter = (typeof OUTCOME_FILTERS)[number]['id']

export type DiffLine = { kind: 'same' | 'added' | 'removed'; text: string }
