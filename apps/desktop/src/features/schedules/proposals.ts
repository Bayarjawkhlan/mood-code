import { t } from '@lingui/core/macro'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import type { AutomationProposalItem } from '@/features/workspace/types'
import { translate } from '@/lib/i18n'
import type { AutomationChange, AutomationFields, AutomationWorkspace } from '@/lib/ipc'
import { isRecord, oneOf, stringOr } from '@/lib/parse'
import type { Json } from '@/lib/parse'
import { DEFAULT_CHECK_SECS } from './constants'
import { durationLabel, filterLabel, whenLabel } from './labels'
import type { DraftTrigger, Schedule, ScheduleDraft } from './types'

type ProposalDetail = AutomationProposalItem['details'][number]

// A trigger the change leaves as it was keeps its id, and with it its place in time.
const mergeTriggers = (
  whens: NonNullable<AutomationFields['triggers']>,
  before: ReadonlyArray<DraftTrigger>,
  newId: () => string
) => {
  const left = [...before]
  return whens.map((when): DraftTrigger => {
    const at = left.findIndex((trigger) => JSON.stringify(trigger.when) === JSON.stringify(when))
    const [same] = at === -1 ? [] : left.splice(at, 1)
    return same ?? { id: newId(), when }
  })
}

export const withFields = (
  base: ScheduleDraft,
  fields: AutomationFields,
  usual: AutomationWorkspace,
  newId: () => string
): ScheduleDraft => {
  const folder = fields.workspace === 'none' ? null : (fields.folder ?? base.folder)
  const isMoved = folder !== base.folder
  const command = fields.checkCommand?.trim()
  const { timeLimitMinutes } = fields
  return {
    ...base,
    name: fields.name ?? base.name,
    description: fields.description ?? base.description,
    instructions: fields.instructions ?? base.instructions,
    folder,
    workspace: folder === null ? 'none' : (fields.workspace ?? (isMoved ? usual : base.workspace)),
    triggers: fields.triggers ? mergeTriggers(fields.triggers, base.triggers, newId) : base.triggers,
    choice: fields.access ? { ...base.choice, access: fields.access } : base.choice,
    check:
      command === undefined
        ? base.check
        : command === ''
          ? null
          : { command, timeoutSecs: base.check?.timeoutSecs ?? DEFAULT_CHECK_SECS },
    retries: fields.retries ?? base.retries,
    timeLimitMinutes:
      timeLimitMinutes === undefined ? base.timeLimitMinutes : timeLimitMinutes === 0 ? null : timeLimitMinutes
  }
}

const workspaceLabel = (workspace: AutomationWorkspace) => {
  switch (workspace) {
    case 'none':
      return t`Without a project`
    case 'checkout':
      return t`In the project’s own folder`
    case 'worktree':
      return t`In a new worktree per run`
  }
}

// Everything the change sets, in words. `has` says whether a field is part of it. The access and the check are always
// there: they decide what can happen unwatched, also when the change is about something else. They come last, next to the
// buttons, and the instructions come first, because only those scroll.
export const draftDetails = (
  draft: ScheduleDraft,
  has: (field: keyof AutomationFields) => boolean,
  schedules: ReadonlyArray<Pick<Schedule, 'id' | 'name'>>
): Array<ProposalDetail> => {
  const access = ACCESS_OPTIONS.find((option) => option.id === draft.choice.access)
  const details: Array<ProposalDetail | null> = [
    has('instructions') ? { label: t`Instructions`, text: draft.instructions, isExact: true, isLong: true } : null,
    has('triggers')
      ? {
          label: t`Starts`,
          text:
            draft.triggers.length === 0
              ? t`Only by hand`
              : draft.triggers
                  .map(({ when }) =>
                    [whenLabel(when, schedules), ...(when.type === 'github' ? when.filters.map(filterLabel) : [])].join(
                      ', '
                    )
                  )
                  .join('\n')
        }
      : null,
    has('folder') || has('workspace')
      ? { label: t`Where`, text: [workspaceLabel(draft.workspace), draft.folder].filter(Boolean).join('\n') }
      : null,
    has('retries') && draft.retries > 0 ? { label: t`Tries after a failure`, text: String(draft.retries) } : null,
    has('timeLimitMinutes')
      ? {
          label: t`Time limit`,
          text: draft.timeLimitMinutes === null ? t`None` : durationLabel(draft.timeLimitMinutes * 60)
        }
      : null,
    has('name') ? { label: t`Name`, text: draft.name } : null,
    has('description') && draft.description !== '' ? { label: t`Description`, text: draft.description } : null,
    {
      label: t`Access`,
      text: access ? translate(access.label) : draft.choice.access,
      ...(draft.choice.access === 'full' && { isRisky: true })
    },
    {
      label: t`Runs first, without asking`,
      text: draft.check?.command ?? t`Nothing`,
      ...(draft.check && { isRisky: true, isExact: true })
    }
  ]
  return details.filter((detail) => detail !== null)
}

export const targetIdOf = (change: AutomationChange) => (change.type === 'create' ? null : change.scheduleId)

const parseDetail = (raw: unknown): Array<ProposalDetail> =>
  isRecord(raw) && typeof raw.label === 'string' && typeof raw.text === 'string'
    ? [
        {
          label: raw.label,
          text: raw.text,
          ...(raw.isRisky === true && { isRisky: true }),
          ...(raw.isExact === true && { isExact: true }),
          ...(raw.isLong === true && { isLong: true })
        }
      ]
    : []

// What it asked for lives only as long as the app does, so an unanswered card cannot be answered after a restart.
export const parseAutomationProposal = (id: string, raw: Json): AutomationProposalItem | null => {
  const action = oneOf(raw.action, ['create', 'update', 'delete', 'run'], null)
  if (action === null || typeof raw.name !== 'string') return null
  return {
    id,
    kind: 'automationProposal',
    action,
    name: raw.name,
    sentence: stringOr(raw.sentence, ''),
    details: Array.isArray(raw.details) ? raw.details.flatMap(parseDetail) : [],
    status: oneOf(raw.status, ['allowed', 'declined'], 'expired'),
    scheduleId: stringOr(raw.scheduleId, null)
  }
}
