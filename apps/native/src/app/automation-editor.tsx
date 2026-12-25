import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Keyboard, Pressable, View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { type AutomationDraft, MAX_AUTOMATION_INSTRUCTIONS_CHARS, MAX_AUTOMATION_NAME_CHARS } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'

import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { type Saved, createAutomation, saveAutomation, testAutomation } from '@/features/automations/actions'
import {
  type TriggerKind,
  addTrigger,
  canAddTrigger,
  draftOf,
  dropTrigger,
  formOf,
  isEqual,
  rebase,
  setWhen,
  suggestedName
} from '@/features/automations/draft'
import { type Editing, editingKeeper, keptEditing } from '@/features/automations/kept'
import { TRIGGER_KINDS, VARIABLES, optionsText } from '@/features/automations/labels'
import { OptionFields } from '@/features/automations/options'
import { CommandBox, Summary } from '@/features/automations/summary'
import { TriggerCard } from '@/features/automations/trigger-card'
import { useChoices } from '@/features/automations/use-choices'
import { useReview } from '@/features/automations/use-review'
import { WhereFields } from '@/features/automations/where'
import { Banner } from '@/features/bots/parts'
import { Field } from '@/features/jobs/form-parts'
import { FormSheet } from '@/features/jobs/form-sheet'
import { CancelHeader, Label } from '@/features/jobs/sheet'
import { confirmFullAccess } from '@/features/security/confirm-full-access'
import { askFirst } from '@/lib/ask-first'
import { useBusy } from '@/lib/use-busy'
import { useConnection } from '@/stores/connection'
import { useSchedules } from '@/stores/schedules'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Params = { scheduleId?: string; templateId?: string; projectId?: string }

type Note = 'kept' | 'changed' | 'tested' | 'testedSample' | null

async function fetchEditing({ scheduleId, templateId, projectId }: Params): Promise<Editing> {
  if (scheduleId !== undefined) {
    const { automation } = await request({ type: 'getAutomation', scheduleId })
    const { draft, version } = automation
    return { form: formOf(draft), base: draft, saved: { scheduleId, version }, check: null }
  }
  const { draft, check } = await request({
    type: 'newAutomationDraft',
    ...(templateId !== undefined && { templateId }),
    ...(projectId !== undefined && { projectId })
  })
  return { form: formOf(draft), base: draft, saved: null, check }
}

function openPage(scheduleId: string) {
  router.back()
  router.push({ pathname: '/schedule/[scheduleId]', params: { scheduleId } })
}

export default function AutomationEditorSheet() {
  const { t } = useLingui()
  const params = useLocalSearchParams<Params>()
  const { scheduleId, templateId, projectId } = params
  const what = scheduleId ?? `new ${templateId ?? ''} ${projectId ?? ''}`
  const [editing, setEditing] = useState<Editing | null>(() => keptEditing(what))
  const [keep] = useState(() => editingKeeper(what))
  const [note, setNote] = useState<Note>(editing ? 'kept' : null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    fetchEditing({ scheduleId, templateId, projectId }).then(
      (loaded) => {
        setError(null)
        setEditing(loaded)
      },
      (failure: unknown) => setError(errorMessage(failure))
    )
  }, [scheduleId, templateId, projectId])

  const isMissing = editing === null
  useEffect(() => {
    if (isMissing) load()
  }, [isMissing, load])

  const title = scheduleId === undefined ? t`New automation` : t`Edit automation`
  if (!editing)
    return (
      <View style={{ flex: 1 }}>
        <CancelHeader title={title} />
        {error === null ? (
          <StateView loading message={t`Loading the automation…`} />
        ) : (
          <StateView
            title={t`Could not load the automation`}
            message={error}
            action={{ label: t`Try again`, onPress: load }}
          />
        )}
      </View>
    )
  return (
    <Editor
      title={title}
      what={what}
      onKeep={keep}
      templateId={templateId}
      editing={editing}
      note={note}
      onNote={setNote}
      onChange={setEditing}
      onStartOver={() => {
        keep(null)
        setNote(null)
        setEditing(null)
      }}
    />
  )
}

type EditorProps = {
  title: string
  what: string
  templateId: string | undefined
  editing: Editing
  note: Note
  onKeep: (editing: Editing | null) => void
  onNote: (note: Note) => void
  onChange: (editing: Editing) => void
  onStartOver: () => void
}

function Editor(props: EditorProps) {
  const { title, what, templateId, editing, note, onKeep, onNote, onChange, onStartOver } = props
  const theme = useTheme()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const schedules = useSchedules((state) => state.schedules)
  const { environments, timeZone, providers } = useChoices(connected)
  const { form, base, saved, check } = editing
  const { triggers } = form
  const draft = useMemo(() => draftOf(form), [form])
  const scheduleId = saved?.scheduleId ?? null
  const { review, error, isCurrent } = useReview(draft, scheduleId, connected)
  const [showsOptions, setShowsOptions] = useState(false)
  const [isFullConfirmed, setIsFullConfirmed] = useState(false)
  const [busy, run] = useBusy()
  // A save closes the sheet, so what is typed while it runs would be lost.
  const [saving, setSaving] = useState(false)
  // An answer can come after more was typed, so what is on screen is read here and not from the closure.
  const latest = useRef(editing)
  const isDone = useRef(false)

  useEffect(() => {
    latest.current = editing
  })
  useEffect(
    () => () => {
      const { current } = latest
      onKeep(isDone.current || isEqual(draftOf(current.form), draftOf(formOf(current.base))) ? null : current)
    },
    [onKeep]
  )

  const setForm = (next: typeof form) => {
    latest.current = { ...latest.current, form: next }
    onChange(latest.current)
  }
  const patch = (change: Partial<typeof form.draft>) =>
    setForm({ ...latest.current.form, draft: { ...latest.current.form.draft, ...change } })

  const repos = review?.repos ?? []
  const kinds = (Object.keys(TRIGGER_KINDS) as TriggerKind[]).filter(
    (kind) => canAddTrigger(form, kind) && (kind !== 'after' || (schedules ?? []).some(({ id }) => id !== scheduleId))
  )
  const addActions = kinds.map((kind): MenuAction => ({
    id: kind,
    title: t(TRIGGER_KINDS[kind].label),
    image: TRIGGER_KINDS[kind].image
  }))
  const add = (id: string) => {
    const kind = kinds.find((candidate) => candidate === id)
    if (!kind) return
    Keyboard.dismiss()
    void Haptics.selectionAsync()
    setForm(addTrigger(latest.current.form, kind, { now: Date.now(), repos, scheduleId: '' }))
  }

  const isAccessConfirmed = async (next: AutomationDraft) => {
    if (next.access !== 'full' || isFullConfirmed || (saved !== null && base.access === 'full')) return true
    const isSure = await confirmFullAccess(
      t`Give this automation full access?`,
      t`Its agent will run commands and change files without asking, also while nobody is there.`
    )
    if (isSure) setIsFullConfirmed(true)
    return isSure
  }

  const finish = (id: string) => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    isDone.current = true
    onKeep(null)
    if (what === id) router.back()
    else openPage(id)
  }

  const save = async () => {
    if (!(await isAccessConfirmed(draft))) return
    if (review && review.losesRules > 0 && saved !== null && !(await losesRules(review.losesRules))) return
    Keyboard.dismiss()
    setSaving(true)
    await send().finally(() => setSaving(false))
  }

  const send = async () => {
    if (saved === null) {
      const id = await createAutomation(draft, templateId)
      if (id !== null) finish(id)
      return
    }
    const outcome = await saveAutomation(saved, base, draft)
    if (outcome.type === 'saved') return finish(saved.scheduleId)
    if (outcome.type === 'failed') return
    const { draft: merged, base: theirs, version } = outcome
    // Closing the keyboard can still hand over a last word that `draft` does not have.
    const newest = rebase(draft, draftOf(latest.current.form), merged)
    onChange({ ...editing, form: formOf(newest), base: theirs, saved: { scheduleId: saved.scheduleId, version } })
    onNote('changed')
  }

  const losesRules = (count: number) =>
    askFirst({
      title: t`Forget what it may always do?`,
      message: t`${plural(count, {
        one: 'You allowed it # kind of request for good. This change removes that, so it asks again.',
        other: 'You allowed it # kinds of requests for good. This change removes them, so it asks again.'
      })}`,
      yes: t`Save and forget`,
      destructive: true
    })

  const test = async () => {
    if (!(await isAccessConfirmed(draft))) return
    const outcome = await testAutomation(saved, base, draft, templateId)
    if (!outcome) return
    Keyboard.dismiss()
    const now = latest.current
    const adopted: Saved = outcome.saved
    onChange({ ...now, saved: adopted, base: outcome.base })
    onNote(outcome.sample ? 'testedSample' : 'tested')
  }

  const problem = error ?? review?.problem ?? null
  const hasInstructions = form.draft.instructions.trim() !== ''
  const canSave = connected && !busy && hasInstructions && !(isCurrent && review?.problem)
  const guess = suggestedName(form.draft.instructions)
  const options = optionsText(t, form.draft)
  const hasSchedule = triggers.some(({ trigger }) => trigger.when.type === 'schedule')

  return (
    <FormSheet
      title={title}
      footer={
        <>
          {note === null || note === 'kept' ? null : (
            <Banner icon={note === 'changed' ? 'warning' : 'info'}>
              <Txt variant='meta'>
                {
                  {
                    changed: t`It changed on the computer meanwhile. What you changed is kept and the rest is new. Look over it, then save again.`,
                    tested: t`The test run has begun.`,
                    testedSample: t`The test run has begun, with a made-up event.`
                  }[note]
                }
              </Txt>
              {note !== 'changed' && scheduleId !== null ? (
                <Button label={t`See the run`} fill onPress={() => openPage(scheduleId)} />
              ) : null}
            </Banner>
          )}
          {problem !== null && hasInstructions ? (
            <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 6 }}>
              <Icon name='warning' size={14} color={theme.warn} style={{ marginTop: 3 }} />
              <Txt variant='meta' color={theme.warn} style={{ flex: 1 }}>
                {problem}
              </Txt>
            </View>
          ) : null}
          <Button
            label={saved === null ? t`Create automation` : t`Save`}
            kind='primary'
            grow
            disabled={!canSave}
            onPress={() => run(save)}
          />
          <Button label={t`Test run…`} grow disabled={!canSave} onPress={() => run(test)} />
        </>
      }
    >
      <View pointerEvents={saving ? 'none' : 'auto'} style={{ opacity: saving ? 0.6 : 1 }}>
        {note === 'kept' ? (
          <View style={{ paddingHorizontal: 17, paddingBottom: 14 }}>
            <Banner icon='info'>
              <Txt variant='meta'>{t`This is what you had typed before the sheet was closed.`}</Txt>
              <Button label={t`Start over`} fill onPress={onStartOver} />
            </Banner>
          </View>
        ) : null}
        {review && review.sentence !== '' && hasInstructions ? (
          <Summary sentence={review.sentence} times={review.nextTimes} timeZone={timeZone} />
        ) : null}

        <View style={{ paddingHorizontal: 17, paddingTop: 14, gap: 10 }}>
          <Field
            tall
            label={t`Instructions`}
            value={form.draft.instructions}
            placeholder={t`What should the agent do each time? For example: look at new issues and say which ones are urgent.`}
            maxLength={MAX_AUTOMATION_INSTRUCTIONS_CHARS}
            autoFocus={saved === null && !hasInstructions}
            onChangeText={(instructions) => patch({ instructions })}
          />
          <Field
            label={t`Name`}
            value={form.draft.name}
            placeholder={guess === '' ? t`Name` : guess}
            maxLength={MAX_AUTOMATION_NAME_CHARS}
            submitBehavior='blurAndSubmit'
            returnKeyType='done'
            onChangeText={(name) => patch({ name: name.replace(/\n/g, ' ') })}
          />
          {check === null ? null : <CommandBox command={check} />}
        </View>

        <Label>{t`When`}</Label>
        <View style={{ gap: 12 }}>
          {triggers.map(({ key, trigger }) => (
            <TriggerCard
              key={key}
              when={trigger.when}
              ownId={scheduleId}
              offeredRepos={repos}
              onChange={(when) => setForm(setWhen(latest.current.form, key, when))}
              onRemove={() => setForm(dropTrigger(latest.current.form, key))}
            />
          ))}
          {triggers.length === 0 ? (
            <Txt variant='meta' tone='secondary' style={{ paddingHorizontal: 23 }}>
              {t`Only when you start it.`}
            </Txt>
          ) : null}
          {addActions.length === 0 ? null : (
            <View style={{ paddingHorizontal: 17 }}>
              <MenuView
                title={t`When should it run?`}
                actions={addActions}
                colorScheme={theme.scheme}
                onPressAction={({ nativeEvent }) => add(nativeEvent.event)}
              >
                <View
                  accessible
                  accessibilityRole='button'
                  accessibilityLabel={triggers.length === 0 ? t`Choose when it runs` : t`Add another time or event`}
                  style={{
                    minHeight: 48,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    paddingHorizontal: 14,
                    borderRadius: RADIUS,
                    borderWidth: HAIRLINE,
                    borderColor: theme.line2
                  }}
                >
                  <Icon name='plus' size={15} color={theme.tint} weight='semibold' />
                  <Txt tone='tint'>{triggers.length === 0 ? t`Choose when it runs` : t`Add another time or event`}</Txt>
                </View>
              </MenuView>
            </View>
          )}
        </View>

        <Label>{t`Where and who`}</Label>
        <WhereFields
          draft={form.draft}
          environments={environments}
          providers={providers}
          onChange={(change) => {
            if (change.access === 'full') setIsFullConfirmed(true)
            patch(change)
          }}
        />

        <Pressable
          onPress={() => setShowsOptions((current) => !current)}
          accessibilityRole='button'
          accessibilityState={{ expanded: showsOptions }}
          style={({ pressed }) => ({
            minHeight: 56,
            marginTop: 12,
            paddingHorizontal: 23,
            paddingVertical: 8,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            opacity: pressed ? 0.6 : 1
          })}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <Txt weight='medium'>{t`More options`}</Txt>
            <Txt variant='caption' tone='secondary' numberOfLines={showsOptions ? 1 : 3}>
              {options.length === 0 ? t`Overlap, missed runs, tries, what to tell you` : options.join(' · ')}
            </Txt>
          </View>
          <Icon name={showsOptions ? 'chevronUp' : 'chevronDown'} size={13} color={theme.chevron} weight='semibold' />
        </Pressable>
        {showsOptions ? (
          <View style={{ gap: 0 }}>
            <OptionFields draft={form.draft} hasSchedule={hasSchedule} onChange={patch} />
            <View style={{ paddingHorizontal: 17, paddingTop: 12 }}>
              <MenuView
                title={t`Put into the instructions`}
                actions={VARIABLES.map(({ id, label }) => ({ id, title: t(label) }))}
                colorScheme={theme.scheme}
                onPressAction={({ nativeEvent }) => {
                  const { instructions } = latest.current.form.draft
                  patch({
                    instructions: `${instructions}${/\s$|^$/.test(instructions) ? '' : ' '}{${nativeEvent.event}}`
                  })
                }}
              >
                <View
                  accessible
                  accessibilityRole='button'
                  accessibilityLabel={t`Add a value to the instructions`}
                  style={{ minHeight: 44, paddingHorizontal: 6, flexDirection: 'row', alignItems: 'center', gap: 8 }}
                >
                  <Icon name='braces' size={15} color={theme.tint} />
                  <Txt variant='meta' tone='tint'>{t`Add a value to the instructions`}</Txt>
                </View>
              </MenuView>
            </View>
          </View>
        ) : null}
      </View>
    </FormSheet>
  )
}
