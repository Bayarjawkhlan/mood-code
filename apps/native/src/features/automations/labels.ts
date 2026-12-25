import type { MenuAction } from '@expo/ui/community/menu'
import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import type {
  AutomationDraft,
  AutomationFilter,
  AutomationFilterField,
  AutomationFilterOp,
  AutomationGithubEvent,
  AutomationIfAsked,
  AutomationOutcome,
  AutomationOverlap,
  AutomationProposalAction,
  AutomationProposalStatus,
  AutomationRepeat,
  AutomationSession,
  AutomationTell,
  AutomationWhen
} from '@mood-code/protocol'

import type { IconName } from '@/components/icon'
import type { RepeatKind, TriggerKind } from '@/features/automations/draft'
import { whenText } from '@/features/jobs/times'
import { type Translate, i18n } from '@/locales/i18n'

export const TRIGGER_KINDS: Record<
  TriggerKind,
  { label: MessageDescriptor; icon: IconName; image: MenuAction['image'] }
> = {
  schedule: { label: msg`On a schedule`, icon: 'clock', image: 'clock' },
  once: { label: msg`Once`, icon: 'calendar', image: 'calendar' },
  github: { label: msg`On GitHub`, icon: 'pullRequest', image: 'arrow.triangle.pull' },
  webCall: { label: msg`On a web call`, icon: 'link', image: 'link' },
  after: { label: msg`After another automation`, icon: 'automation', image: 'clock.arrow.circlepath' }
}

export const REPEAT_LABELS: Record<RepeatKind, MessageDescriptor> = {
  weekdays: msg`Weekdays`,
  daily: msg`Every day`,
  weekly: msg`Every week`,
  monthly: msg`Every month`,
  hourly: msg`Every hour`,
  minutes: msg`Every few minutes`,
  custom: msg`Cron pattern`
}

export const EVENT_LABELS: Record<AutomationGithubEvent, MessageDescriptor> = {
  issueOpened: msg`Issue opened`,
  issueLabeled: msg`Issue labeled`,
  pullRequestOpened: msg`Pull request opened`,
  pullRequestReady: msg`Pull request ready for review`,
  reviewRequested: msg`Review requested from you`,
  pullRequestMerged: msg`Pull request merged`,
  pullRequestClosed: msg`Pull request closed without merging`,
  ciFailed: msg`CI failed`,
  ciPassed: msg`CI passed`,
  releasePublished: msg`Release published`
}

export const FIELD_LABELS: Record<AutomationFilterField, MessageDescriptor> = {
  author: msg`Author`,
  title: msg`Title`,
  label: msg`Label`,
  baseBranch: msg`Base branch`,
  headBranch: msg`Head branch`,
  draft: msg`Draft`
}

export const OP_LABELS: Record<AutomationFilterOp, MessageDescriptor> = {
  is: msg`is`,
  isNot: msg`is not`,
  contains: msg`contains`,
  startsWith: msg`starts with`
}

export const OUTCOME_LABELS: Record<AutomationOutcome, MessageDescriptor> = {
  finished: msg`When it finishes`,
  succeeded: msg`Only if it succeeded`,
  failed: msg`Only if it failed`
}

export const OVERLAP_LABELS: Record<AutomationOverlap, MessageDescriptor> = {
  skip: msg`Skip the new one`,
  wait: msg`Wait for it`,
  parallel: msg`Run side by side`
}

export const SESSION_LABELS: Record<AutomationSession, MessageDescriptor> = {
  fresh: msg`A new one each run`,
  continue: msg`Continue the same one`
}

export const ASKED_LABELS: Record<AutomationIfAsked, MessageDescriptor> = {
  refuse: msg`Say no and go on`,
  wait: msg`Wait for my answer`
}

export const TELL_LABELS: Record<AutomationTell, MessageDescriptor> = {
  problems: msg`If it fails or needs me`,
  every: msg`After every run`,
  never: msg`Never`
}

export const VARIABLES: readonly { id: string; label: MessageDescriptor }[] = [
  { id: 'date', label: msg`Today’s date` },
  { id: 'last.result', label: msg`The last run’s result` },
  { id: 'event.title', label: msg`Title of what started the run` },
  { id: 'event.url', label: msg`Its link` },
  { id: 'event.text', label: msg`Its text, or the text of a web call` }
]

export const PROPOSAL_TITLES: Record<AutomationProposalAction, MessageDescriptor> = {
  create: msg`Make an automation?`,
  update: msg`Change an automation?`,
  delete: msg`Delete an automation?`,
  run: msg`Run an automation?`
}

export const PROPOSAL_STATES: Record<AutomationProposalStatus, MessageDescriptor> = {
  asking: msg`Waits for your answer`,
  allowed: msg`Approved`,
  declined: msg`Turned down`,
  expired: msg`No longer valid`
}

// 2023-01-01 was a Sunday, which is day 0.
export const weekdayName = (day: number, style: 'long' | 'short' | 'narrow') =>
  new Intl.DateTimeFormat(i18n.locale, { weekday: style }).format(new Date(2023, 0, 1 + day))

export const WEEK: readonly number[] = [1, 2, 3, 4, 5, 6, 0]

export const clockText = (hour: number, minute: number) =>
  new Intl.DateTimeFormat(i18n.locale, { hour: 'numeric', minute: '2-digit' }).format(
    new Date(2000, 0, 1, hour, minute)
  )

function repeatText(t: Translate, repeat: AutomationRepeat) {
  switch (repeat.type) {
    case 'minutes': {
      const { every } = repeat
      return t(msg`Every ${every} minutes`)
    }
    case 'hourly': {
      const minute = String(repeat.minute).padStart(2, '0')
      return t(msg`Every hour at :${minute}`)
    }
    case 'daily': {
      const time = clockText(repeat.hour, repeat.minute)
      return t(msg`Every day at ${time}`)
    }
    case 'weekdays': {
      const time = clockText(repeat.hour, repeat.minute)
      return t(msg`Weekdays at ${time}`)
    }
    case 'weekly': {
      const time = clockText(repeat.hour, repeat.minute)
      const style = repeat.weekdays.length > 2 ? 'short' : 'long'
      const days = WEEK.filter((day) => repeat.weekdays.includes(day))
        .map((day) => weekdayName(day, style))
        .join(', ')
      return t(msg`${days} at ${time}`)
    }
    case 'monthly': {
      const time = clockText(repeat.hour, repeat.minute)
      const { day } = repeat
      return t(msg`On day ${day} of the month at ${time}`)
    }
    case 'custom': {
      const { cron } = repeat
      return t(msg`Cron pattern ${cron}`)
    }
  }
}

export function whenLabel(t: Translate, when: AutomationWhen, nameOf: (scheduleId: string) => string | undefined) {
  switch (when.type) {
    case 'schedule':
      return repeatText(t, when.repeat)
    case 'once':
      return whenText(t, when.at)
    case 'github':
      return t(EVENT_LABELS[when.event])
    case 'webCall':
      return t(TRIGGER_KINDS.webCall.label)
    case 'after':
      return nameOf(when.scheduleId) ?? t(msg`Pick an automation`)
  }
}

export function filterText(t: Translate, { field, op, value }: AutomationFilter) {
  if (field === 'draft') return (value === 'true') === (op === 'is') ? t(msg`Is a draft`) : t(msg`Is not a draft`)
  const compared = `${t(FIELD_LABELS[field])} ${t(OP_LABELS[op])}`
  return t(msg`${compared} “${value}”`)
}

export function missedText(t: Translate, missed: AutomationDraft['missed']) {
  switch (missed.type) {
    case 'run':
      return t(msg`Run once when it wakes`)
    case 'within': {
      const { hours } = missed
      return t(msg`${plural(hours, { one: 'Run if at most # hour late', other: 'Run if at most # hours late' })}`)
    }
    case 'skip':
      return t(msg`Skip it`)
  }
}

export function retriesText(t: Translate, count: number) {
  if (count === 0) return t(msg`Do not try again`)
  return t(msg`${plural(count, { one: 'Try # more time', other: 'Try # more times' })}`)
}

export function limitText(t: Translate, minutes: number | null) {
  return minutes === null ? t(msg`None`) : t(msg`${plural(minutes, { one: '# minute', other: '# minutes' })}`)
}

// What differs from a new automation, for the line that stands for the folded options.
export function optionsText(t: Translate, draft: Omit<AutomationDraft, 'triggers'>) {
  const { missed, overlap, session, ifAsked, tell, retries, timeLimitMinutes } = draft
  return [
    missed.type === 'run' ? null : missedText(t, missed),
    overlap === 'skip' ? null : t(OVERLAP_LABELS[overlap]),
    session === 'fresh' ? null : t(SESSION_LABELS[session]),
    ifAsked === 'refuse' ? null : t(ASKED_LABELS[ifAsked]),
    retries === 0 ? null : retriesText(t, retries),
    timeLimitMinutes === null ? null : limitText(t, timeLimitMinutes),
    tell === 'problems' ? null : t(TELL_LABELS[tell])
  ].filter((part) => part !== null)
}
