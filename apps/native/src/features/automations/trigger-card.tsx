import { useState } from 'react'

import { Pressable, View } from 'react-native'

import { DateTimePicker } from '@expo/ui/community/datetime-picker'
import { useLingui } from '@lingui/react/macro'
import {
  type AutomationFilter,
  type AutomationFilterField,
  type AutomationFilterOp,
  type AutomationGithubEvent,
  type AutomationOutcome,
  type AutomationRepeat,
  type AutomationWhen,
  MAX_AUTOMATION_FILTERS,
  MAX_AUTOMATION_FILTER_CHARS,
  MAX_AUTOMATION_REPOS
} from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { GroupCard } from '@/components/grouped'
import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { type RepeatKind, repeatAs, toggleWeekday } from '@/features/automations/draft'
import {
  EVENT_LABELS,
  FIELD_LABELS,
  OP_LABELS,
  OUTCOME_LABELS,
  REPEAT_LABELS,
  TRIGGER_KINDS,
  WEEK,
  weekdayName
} from '@/features/automations/labels'
import { AddRow, Field, MenuValue, Setting } from '@/features/jobs/form-parts'
import { Choice } from '@/features/jobs/sheet'
import { useSchedules } from '@/stores/schedules'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const EVERY = [5, 10, 15, 20, 30, 45, 60, 90, 120, 240, 480, 720]
const MINUTES = Array.from({ length: 12 }, (_, index) => index * 5)
const DAYS = Array.from({ length: 31 }, (_, index) => index + 1)
const YEAR_MS = 365 * 24 * 60 * 60_000
const REPO = /^[\w.-]+\/[\w.-]+$/

const withOwn = (list: readonly number[], own: number) =>
  list.includes(own) ? list : [...list, own].sort((a, b) => a - b)

type WhenProps<T extends AutomationWhen['type']> = {
  when: Extract<AutomationWhen, { type: T }>
  onChange: (when: AutomationWhen) => void
}

function Weekdays({ picked, onChange }: { picked: readonly number[]; onChange: (days: number[]) => void }) {
  const theme = useTheme()
  return (
    <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 14, paddingBottom: 12 }}>
      {WEEK.map((day) => {
        const selected = picked.includes(day)
        return (
          <Pressable
            key={day}
            onPress={() => {
              void Haptics.selectionAsync()
              onChange(toggleWeekday(picked, day))
            }}
            accessibilityRole='checkbox'
            accessibilityState={{ checked: selected }}
            accessibilityLabel={weekdayName(day, 'long')}
            style={({ pressed }) => ({
              flex: 1,
              height: 44,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: RADIUS,
              borderWidth: HAIRLINE,
              borderColor: selected ? theme.text : theme.line2,
              backgroundColor: selected ? theme.text : 'transparent',
              opacity: pressed ? 0.6 : 1
            })}
          >
            <Txt
              variant='meta'
              weight='medium'
              color={selected ? theme.background : theme.text}
              maxFontSizeMultiplier={1.3}
            >
              {weekdayName(day, 'short').slice(0, 2)}
            </Txt>
          </Pressable>
        )
      })}
    </View>
  )
}

function Clock({ hour, minute, onChange }: { hour: number; minute: number; onChange: (h: number, m: number) => void }) {
  const theme = useTheme()
  const { i18n } = useLingui()
  return (
    <View style={{ paddingRight: 8 }}>
      <DateTimePicker
        value={new Date(2000, 0, 1, hour, minute)}
        mode='time'
        display='compact'
        locale={i18n.locale}
        themeVariant={theme.scheme}
        accentColor={theme.tint}
        onValueChange={(_, date) => onChange(date.getHours(), date.getMinutes())}
      />
    </View>
  )
}

function RepeatFields({ when, onChange }: WhenProps<'schedule'>) {
  const { t } = useLingui()
  const { repeat } = when
  const set = (next: AutomationRepeat) => onChange({ ...when, repeat: next })
  const kinds = Object.keys(REPEAT_LABELS) as RepeatKind[]
  return (
    <>
      <Setting
        label={t`Repeats`}
        separator
        trailing={
          <MenuValue
            label={t`Repeats`}
            value={t(REPEAT_LABELS[repeat.type])}
            options={kinds.map((kind) => ({ id: kind, label: t(REPEAT_LABELS[kind]) }))}
            selected={repeat.type}
            onChoose={(id) => set(repeatAs(id as RepeatKind, repeat))}
          />
        }
      />
      {repeat.type === 'weekly' ? (
        <View style={{ paddingTop: 10 }}>
          <Weekdays picked={repeat.weekdays} onChange={(weekdays) => set({ ...repeat, weekdays })} />
        </View>
      ) : null}
      {repeat.type === 'monthly' ? (
        <Setting
          label={t`Day of the month`}
          hint={repeat.day > 28 ? t`Months without that day are left out.` : undefined}
          separator
          trailing={
            <MenuValue
              label={t`Day of the month`}
              value={String(repeat.day)}
              options={DAYS.map((day) => ({ id: String(day), label: String(day) }))}
              selected={String(repeat.day)}
              onChoose={(id) => set({ ...repeat, day: Number(id) })}
            />
          }
        />
      ) : null}
      {'hour' in repeat ? (
        <Setting
          label={t`At`}
          trailing={
            <Clock
              hour={repeat.hour}
              minute={repeat.minute}
              onChange={(hour, minute) => set({ ...repeat, hour, minute })}
            />
          }
        />
      ) : null}
      {repeat.type === 'hourly' ? (
        <Setting
          label={t`Minute`}
          trailing={
            <MenuValue
              label={t`Minute`}
              value={`:${String(repeat.minute).padStart(2, '0')}`}
              options={withOwn(MINUTES, repeat.minute).map((minute) => ({
                id: String(minute),
                label: `:${String(minute).padStart(2, '0')}`
              }))}
              selected={String(repeat.minute)}
              onChoose={(id) => set({ type: 'hourly', minute: Number(id) })}
            />
          }
        />
      ) : null}
      {repeat.type === 'minutes' ? (
        <Setting
          label={t`Every`}
          trailing={
            <MenuValue
              label={t`Every`}
              value={t`${repeat.every} minutes`}
              options={withOwn(EVERY, repeat.every).map((every) => ({ id: String(every), label: t`${every} minutes` }))}
              selected={String(repeat.every)}
              onChoose={(id) => set({ type: 'minutes', every: Number(id) })}
            />
          }
        />
      ) : null}
      {repeat.type === 'custom' ? (
        <Field
          plain
          label={t`Cron pattern`}
          value={repeat.cron}
          placeholder='0 9 * * 1-5'
          autoCapitalize='none'
          autoCorrect={false}
          submitBehavior='blurAndSubmit'
          onChangeText={(cron) => set({ type: 'custom', cron: cron.replace(/\n/g, '') })}
        />
      ) : null}
    </>
  )
}

function OnceField({ when, onChange }: WhenProps<'once'>) {
  const theme = useTheme()
  const { t, i18n } = useLingui()
  const [now] = useState(() => Date.now())
  return (
    <Setting
      label={t`At`}
      trailing={
        <View style={{ paddingRight: 8 }}>
          <DateTimePicker
            value={new Date(when.at)}
            mode='datetime'
            display='compact'
            minimumDate={new Date(now)}
            maximumDate={new Date(now + YEAR_MS)}
            locale={i18n.locale}
            themeVariant={theme.scheme}
            accentColor={theme.tint}
            onValueChange={(_, date) => onChange({ type: 'once', at: date.getTime() })}
          />
        </View>
      }
    />
  )
}

function Remove({ label, onPress }: { label: string; onPress: () => void }) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole='button'
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.5 : 1
      })}
    >
      <Icon name='minusCircle' size={18} color={theme.textSecondary} />
    </Pressable>
  )
}

function FilterRow({
  filter,
  onChange,
  onRemove
}: {
  filter: AutomationFilter
  onChange: (filter: AutomationFilter) => void
  onRemove: () => void
}) {
  const theme = useTheme()
  const { t } = useLingui()
  const { field, op, value } = filter
  const isDraft = field === 'draft'
  const setField = (next: AutomationFilterField) => {
    if (next === field) return
    onChange(
      next === 'draft'
        ? { field: next, op: 'is', value: 'true' }
        : { field: next, op: isDraft ? 'is' : op, value: isDraft ? '' : value }
    )
  }
  const draftState = (value === 'true') === (op === 'is') ? 'yes' : 'no'
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 6 }}>
        <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap' }}>
          <MenuValue
            label={t`Condition`}
            value={t(FIELD_LABELS[field])}
            options={Object.entries(FIELD_LABELS).map(([id, label]) => ({ id, label: t(label) }))}
            selected={field}
            onChoose={(id) => setField(id as AutomationFilterField)}
          />
          {isDraft ? (
            <MenuValue
              label={t`Draft`}
              value={draftState === 'yes' ? t`Yes` : t`No`}
              options={[
                { id: 'yes', label: t`Yes` },
                { id: 'no', label: t`No` }
              ]}
              selected={draftState}
              onChoose={(id) => onChange({ field, op: 'is', value: id === 'yes' ? 'true' : 'false' })}
            />
          ) : (
            <MenuValue
              label={t`How it compares`}
              value={t(OP_LABELS[op])}
              options={Object.entries(OP_LABELS).map(([id, label]) => ({ id, label: t(label) }))}
              selected={op}
              onChoose={(id) => onChange({ ...filter, op: id as AutomationFilterOp })}
            />
          )}
        </View>
        <Remove label={t`Remove the condition`} onPress={onRemove} />
      </View>
      {isDraft ? null : (
        <Field
          plain
          label={t`Value`}
          value={value}
          placeholder={t`What it has to be`}
          maxLength={MAX_AUTOMATION_FILTER_CHARS}
          autoCapitalize='none'
          autoCorrect={false}
          submitBehavior='blurAndSubmit'
          onChangeText={(text) => onChange({ ...filter, value: text.replace(/\n/g, '') })}
        />
      )}
      <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 14 }} />
    </View>
  )
}

function GithubFields({ when, offered, onChange }: WhenProps<'github'> & { offered: readonly string[] }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { repos, filters } = when
  const [typed, setTyped] = useState('')
  const [adding, setAdding] = useState(false)
  const listed = [...new Set([...offered, ...repos])]
  const toggle = (repo: string) => {
    void Haptics.selectionAsync()
    if (repos.includes(repo)) onChange({ ...when, repos: repos.filter((one) => one !== repo) })
    else if (repos.length < MAX_AUTOMATION_REPOS) onChange({ ...when, repos: [...repos, repo] })
  }
  const add = () => {
    const repo = typed
      .trim()
      .replace(/^https?:\/\/github\.com\//, '')
      .replace(/\.git$/, '')
    if (!REPO.test(repo)) return
    if (!repos.includes(repo)) toggle(repo)
    setTyped('')
    setAdding(false)
  }
  const setFilter = (at: number, filter: AutomationFilter) =>
    onChange({ ...when, filters: filters.map((one, index) => (index === at ? filter : one)) })
  return (
    <>
      <Setting
        label={t`Event`}
        hint={when.event === 'reviewRequested' ? t`Asked of the account that gh uses on the computer.` : undefined}
        separator
        trailing={
          <MenuValue
            label={t`Event`}
            value={t(EVENT_LABELS[when.event])}
            options={Object.entries(EVENT_LABELS).map(([id, label]) => ({ id, label: t(label) }))}
            selected={when.event}
            onChoose={(id) => onChange({ ...when, event: id as AutomationGithubEvent })}
          />
        }
      />
      {listed.map((repo) => (
        <Choice
          key={repo}
          multiple
          separator
          title={repo}
          selected={repos.includes(repo)}
          onPress={() => toggle(repo)}
        />
      ))}
      {adding || listed.length === 0 ? (
        <View>
          <Field
            plain
            autoFocus={adding}
            label={t`Repository`}
            value={typed}
            placeholder={t`owner/name`}
            autoCapitalize='none'
            autoCorrect={false}
            keyboardType='url'
            returnKeyType='done'
            submitBehavior='blurAndSubmit'
            onSubmitEditing={add}
            onBlur={add}
            onChangeText={(text) => setTyped(text.replace(/\s/g, ''))}
          />
          <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 14 }} />
        </View>
      ) : (
        <AddRow label={t`Another repository`} onPress={() => setAdding(true)} />
      )}
      {filters.map((filter, index) => (
        <FilterRow
          key={index}
          filter={filter}
          onChange={(next) => setFilter(index, next)}
          onRemove={() => onChange({ ...when, filters: filters.filter((_, at) => at !== index) })}
        />
      ))}
      {filters.length < MAX_AUTOMATION_FILTERS ? (
        <AddRow
          label={filters.length === 0 ? t`Only when…` : t`And only when…`}
          onPress={() => onChange({ ...when, filters: [...filters, { field: 'label', op: 'is', value: '' }] })}
        />
      ) : null}
    </>
  )
}

function AfterFields({ when, ownId, onChange }: WhenProps<'after'> & { ownId: string | null }) {
  const { t } = useLingui()
  const schedules = useSchedules((state) => state.schedules)
  const others = (schedules ?? []).filter(({ id }) => id !== ownId)
  const picked = others.find(({ id }) => id === when.scheduleId)
  return (
    <>
      <Setting
        label={t`Automation`}
        separator
        trailing={
          <MenuValue
            label={t`Automation`}
            value={picked?.name ?? t`Pick an automation`}
            options={others.map(({ id, name }) => ({ id, label: name }))}
            selected={when.scheduleId}
            onChoose={(scheduleId) => onChange({ ...when, scheduleId })}
          />
        }
      />
      <Setting
        label={t`Starts`}
        trailing={
          <MenuValue
            label={t`Starts`}
            value={t(OUTCOME_LABELS[when.outcome])}
            options={Object.entries(OUTCOME_LABELS).map(([id, label]) => ({ id, label: t(label) }))}
            selected={when.outcome}
            onChoose={(id) => onChange({ ...when, outcome: id as AutomationOutcome })}
          />
        }
      />
    </>
  )
}

type Props = {
  when: AutomationWhen
  ownId: string | null
  offeredRepos: readonly string[]
  onChange: (when: AutomationWhen) => void
  onRemove: () => void
}

export function TriggerCard({ when, ownId, offeredRepos, onChange, onRemove }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const kind = TRIGGER_KINDS[when.type]
  const label = t(kind.label)
  return (
    <GroupCard>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 14, gap: 10, minHeight: 46 }}>
        <Icon name={kind.icon} size={16} color={theme.textSecondary} />
        <Txt weight='medium' style={{ flex: 1 }}>
          {label}
        </Txt>
        <Remove label={t`Remove: ${label}`} onPress={onRemove} />
      </View>
      <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 14 }} />
      {when.type === 'schedule' ? <RepeatFields when={when} onChange={onChange} /> : null}
      {when.type === 'once' ? <OnceField when={when} onChange={onChange} /> : null}
      {when.type === 'github' ? <GithubFields when={when} offered={offeredRepos} onChange={onChange} /> : null}
      {when.type === 'after' ? <AfterFields when={when} ownId={ownId} onChange={onChange} /> : null}
      {when.type === 'webCall' ? (
        <Txt variant='meta' tone='secondary' style={{ padding: 14 }}>
          {t`Its address and token are made on the computer: open the automation there once it is saved. Calls are refused until then.`}
        </Txt>
      ) : null}
    </GroupCard>
  )
}
