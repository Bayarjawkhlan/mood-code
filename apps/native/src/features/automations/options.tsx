import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import {
  type AutomationDraft,
  type AutomationIfAsked,
  type AutomationOverlap,
  type AutomationSession,
  type AutomationTell,
  MAX_AUTOMATION_DESCRIPTION_CHARS
} from '@mood-code/protocol'

import { GroupCard } from '@/components/grouped'
import {
  ASKED_LABELS,
  OVERLAP_LABELS,
  SESSION_LABELS,
  TELL_LABELS,
  limitText,
  missedText,
  retriesText
} from '@/features/automations/labels'
import { Field, MenuValue, Setting } from '@/features/jobs/form-parts'

type Draft = Omit<AutomationDraft, 'triggers'>

type Props = { draft: Draft; hasSchedule: boolean; onChange: (patch: Partial<Draft>) => void }

const RETRIES = [0, 1, 2, 3]
const LIMITS = [5, 10, 15, 30, 45, 60, 90, 120, 180, 240, 360]
const HOURS = [1, 2, 4, 8, 12, 24]
const NONE = 'none'

const withOwn = (list: readonly number[], own: number | null) =>
  own === null || list.includes(own) ? list : [...list, own].sort((a, b) => a - b)

export function OptionFields({ draft, hasSchedule, onChange }: Props) {
  const { t } = useLingui()
  const { missed, overlap, session, ifAsked, tell, retries, timeLimitMinutes, workspace } = draft
  const hours = missed.type === 'within' ? missed.hours : null
  const missedId = (value: AutomationDraft['missed']) => (value.type === 'within' ? String(value.hours) : value.type)
  const missedChoices: AutomationDraft['missed'][] = [
    { type: 'run' },
    ...withOwn(HOURS, hours).map((count) => ({ type: 'within' as const, hours: count })),
    { type: 'skip' }
  ]
  return (
    <>
      <GroupCard>
        <Setting
          label={t`If the last run is still going`}
          hint={
            overlap === 'parallel' && workspace !== 'worktree'
              ? t`Side by side needs a new worktree per run. Without one it skips.`
              : undefined
          }
          separator
          trailing={
            <MenuValue
              label={t`If the last run is still going`}
              value={t(OVERLAP_LABELS[overlap])}
              options={Object.entries(OVERLAP_LABELS).map(([id, label]) => ({ id, label: t(label) }))}
              selected={overlap}
              onChoose={(id) => onChange({ overlap: id as AutomationOverlap })}
            />
          }
        />
        {hasSchedule ? (
          <Setting
            label={t`If the computer was asleep`}
            separator
            trailing={
              <MenuValue
                label={t`If the computer was asleep`}
                value={missedText(t, missed)}
                options={missedChoices.map((choice) => ({ id: missedId(choice), label: missedText(t, choice) }))}
                selected={missedId(missed)}
                onChoose={(id) => onChange({ missed: missedChoices.find((one) => missedId(one) === id) ?? missed })}
              />
            }
          />
        ) : null}
        <Setting
          label={t`If the agent asks`}
          hint={ifAsked === 'wait' ? t`The run stops until you answer. It shows in the Inbox.` : undefined}
          separator
          trailing={
            <MenuValue
              label={t`If the agent asks`}
              value={t(ASKED_LABELS[ifAsked])}
              options={Object.entries(ASKED_LABELS).map(([id, label]) => ({ id, label: t(label) }))}
              selected={ifAsked}
              onChoose={(id) => onChange({ ifAsked: id as AutomationIfAsked })}
            />
          }
        />
        <Setting
          label={t`Tell me`}
          trailing={
            <MenuValue
              label={t`Tell me`}
              value={t(TELL_LABELS[tell])}
              options={Object.entries(TELL_LABELS).map(([id, label]) => ({ id, label: t(label) }))}
              selected={tell}
              onChoose={(id) => onChange({ tell: id as AutomationTell })}
            />
          }
        />
      </GroupCard>
      <View style={{ height: 12 }} />
      <GroupCard>
        <Setting
          label={t`If it fails`}
          hint={retries > 0 ? t`Again after 1, 5 and 15 minutes, in the same run.` : undefined}
          separator
          trailing={
            <MenuValue
              label={t`If it fails`}
              value={retriesText(t, retries)}
              options={withOwn(RETRIES, retries).map((count) => ({ id: String(count), label: retriesText(t, count) }))}
              selected={String(retries)}
              onChoose={(id) => onChange({ retries: Number(id) })}
            />
          }
        />
        <Setting
          label={t`Time limit`}
          hint={timeLimitMinutes === null ? undefined : t`Counts working time, not time spent waiting for you.`}
          separator
          trailing={
            <MenuValue
              label={t`Time limit`}
              value={limitText(t, timeLimitMinutes)}
              options={[
                { id: NONE, label: limitText(t, null) },
                ...withOwn(LIMITS, timeLimitMinutes).map((count) => ({ id: String(count), label: limitText(t, count) }))
              ]}
              selected={timeLimitMinutes === null ? NONE : String(timeLimitMinutes)}
              onChoose={(id) => onChange({ timeLimitMinutes: id === NONE ? null : Number(id) })}
            />
          }
        />
        <Setting
          label={t`Thread`}
          hint={
            session === 'continue' ? t`The agent remembers earlier runs, so each run costs a little more.` : undefined
          }
          separator
          trailing={
            <MenuValue
              label={t`Thread`}
              value={t(SESSION_LABELS[session])}
              options={Object.entries(SESSION_LABELS).map(([id, label]) => ({ id, label: t(label) }))}
              selected={session}
              onChoose={(id) => onChange({ session: id as AutomationSession })}
            />
          }
        />
        <Field
          plain
          label={t`Note about it`}
          value={draft.description}
          placeholder={t`A note about it, for yourself`}
          maxLength={MAX_AUTOMATION_DESCRIPTION_CHARS}
          onChangeText={(description) => onChange({ description })}
        />
      </GroupCard>
    </>
  )
}
