import { useState } from 'react'

import { Pressable, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { AutomationDetail, AutomationWhen } from '@mood-code/protocol'
import { router } from 'expo-router'

import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { NativeSwitch } from '@/components/native-controls'
import { ProjectIcon } from '@/components/project-icon'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { TRIGGER_KINDS, filterText, optionsText, whenLabel } from '@/features/automations/labels'
import { NextTimes } from '@/features/automations/summary'
import { accessLabel } from '@/features/bots/labels'
import { Banner, Fact } from '@/features/bots/parts'
import { setEnabled } from '@/features/schedules/actions'
import { useConnection } from '@/stores/connection'
import { useSchedules } from '@/stores/schedules'
import { useProject } from '@/stores/threads'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const LINES = 6

function Instructions({ text }: { text: string }) {
  const theme = useTheme()
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const isLong = text.length > 280 || text.split('\n').length > LINES
  return (
    <Fact label={t`Instructions`}>
      <Pressable
        onPress={() => setOpen((current) => !current)}
        disabled={!isLong}
        accessibilityRole={isLong ? 'button' : undefined}
        accessibilityState={isLong ? { expanded: open } : undefined}
        style={({ pressed }) => ({
          marginTop: 4,
          padding: 14,
          gap: 8,
          borderRadius: RADIUS,
          borderWidth: HAIRLINE,
          borderColor: theme.line,
          backgroundColor: pressed ? theme.selected : theme.surfaceGroup
        })}
      >
        <Txt variant='meta' numberOfLines={open || !isLong ? undefined : LINES}>
          {text}
        </Txt>
        {isLong ? (
          <Txt variant='caption' tone='tint'>
            {open ? t`Show less` : t`Show all of it`}
          </Txt>
        ) : null}
      </Pressable>
    </Fact>
  )
}

function Trigger({ when }: { when: AutomationWhen }) {
  const theme = useTheme()
  const { t } = useLingui()
  const schedules = useSchedules((state) => state.schedules)
  const nameOf = (id: string) => schedules?.find((schedule) => schedule.id === id)?.name
  const detail =
    when.type === 'github'
      ? [when.repos.join(', '), ...when.filters.map((filter) => filterText(t, filter))].filter(Boolean).join(' · ')
      : when.type === 'schedule' || when.type === 'webCall'
        ? null
        : t(TRIGGER_KINDS[when.type].label)
  return (
    <View style={{ flexDirection: 'row', gap: 9, paddingTop: 4 }}>
      <Icon name={TRIGGER_KINDS[when.type].icon} size={15} color={theme.textSecondary} style={{ marginTop: 2 }} />
      <View style={{ flex: 1 }}>
        <Txt variant='meta'>{whenLabel(t, when, nameOf)}</Txt>
        {detail ? (
          <Txt variant='caption' tone='secondary'>
            {detail}
          </Txt>
        ) : null}
      </View>
    </View>
  )
}

type Props = { detail: AutomationDetail | undefined; error: string | null; onRetry: () => void }

export function AutomationAbout({ detail, error, onRetry }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const allPaused = useSchedules((state) => state.allPaused)
  // The native switch has moved by the time a question comes up, so it needs a new value to move back on Cancel.
  const [asked, setAsked] = useState<boolean | null>(null)
  const live = useSchedules((state) => state.schedules?.find((one) => one.id === detail?.schedule.id))
  const place = detail?.draft.place
  const project = useProject(place?.type === 'project' ? place.projectId : null)
  if (!detail)
    return (
      <View style={{ height: 260 }}>
        {error === null ? (
          <StateView loading message={t`Loading the automation…`} />
        ) : (
          <StateView
            title={t`Could not load the automation`}
            message={error}
            action={{ label: t`Try again`, onPress: onRetry }}
          />
        )}
      </View>
    )
  const { draft, sentence, nextTimes, problem, hasCheck, allowedRules, webCallToken, improvement, completed } = detail
  const schedule = live ?? detail.schedule
  const { access, workspace, triggers, instructions, description } = draft
  const options = optionsText(t, draft)
  const projectName = project?.name ?? ''
  const where =
    place?.type === 'noFolder'
      ? t`A new empty folder each run`
      : place?.type === 'folder'
        ? place.path
        : workspace === 'worktree'
          ? t`${projectName}, in a new worktree each run`
          : t`${projectName}, in its own folder`
  const change = async (enabled: boolean) => {
    setAsked(enabled)
    await setEnabled(schedule, enabled)
    setAsked(null)
  }
  const openImprovement = () =>
    router.push({ pathname: '/automation-improvement', params: { scheduleId: schedule.id } })
  return (
    <View style={{ paddingHorizontal: 17, paddingTop: 16, gap: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Txt weight='medium' style={{ flex: 1 }}>
          {sentence}
        </Txt>
        <NativeSwitch
          label={t`On`}
          value={asked ?? schedule.enabled}
          disabled={!connected || asked !== null}
          onValueChange={(enabled) => void change(enabled)}
        />
      </View>
      {problem ? <Banner icon='warning'>{problem}</Banner> : null}
      {detail.environmentGone ? (
        <Banner icon='warning'>{t`The computer it runs on is no longer connected. Edit it to pick another one.`}</Banner>
      ) : null}
      {webCallToken === false ? (
        <Banner icon='warning'>
          {t`Its web call has no token yet, so calls are refused. Make one on the computer: open this automation there.`}
        </Banner>
      ) : null}
      {improvement ? (
        <Banner icon='info'>
          <Txt variant='meta'>{t`Its agent suggests better instructions.`}</Txt>
          <Button label={t`Read them`} fill onPress={openImprovement} />
        </Banner>
      ) : null}
      {completed ? (
        <Txt variant='meta' tone='secondary'>{t`It ran at its time and is done.`}</Txt>
      ) : !schedule.enabled ? (
        <Txt variant='meta' tone='secondary'>{t`Paused. It runs only when you start it.`}</Txt>
      ) : allPaused ? (
        <Txt variant='meta' color={theme.warn}>{t`Held back, because all automations are paused.`}</Txt>
      ) : (
        <NextTimes times={nextTimes} />
      )}
      <Fact label={t`When`}>
        {triggers.length === 0 ? (
          <Txt variant='meta'>{t`Only when you start it.`}</Txt>
        ) : (
          triggers.map(({ id, when }, index) => <Trigger key={id ?? index} when={when} />)
        )}
        {webCallToken === true ? (
          <Txt variant='caption' tone='secondary' style={{ paddingTop: 4 }}>
            {t`The address and the token of its web call are only on the computer.`}
          </Txt>
        ) : null}
      </Fact>
      <Fact label={t`Works in`}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {project ? <ProjectIcon project={project} size={16} /> : null}
          <Txt variant='meta' style={{ flex: 1 }}>
            {where}
          </Txt>
        </View>
      </Fact>
      <Fact label={t`Access`}>
        <Txt variant='meta' color={access === 'full' ? theme.warning : theme.text}>
          {accessLabel(t, access)}
        </Txt>
        {allowedRules > 0 ? (
          <Txt variant='caption' tone='secondary'>
            {t`${plural(allowedRules, {
              one: '# kind of request is always allowed. The computer lists it.',
              other: '# kinds of requests are always allowed. The computer lists them.'
            })}`}
          </Txt>
        ) : null}
      </Fact>
      {hasCheck ? (
        <Fact label={t`Check first`}>
          {t`A command runs before the agent, which starts only if it succeeds. It can be read and changed on the computer.`}
        </Fact>
      ) : null}
      {options.length > 0 ? <Fact label={t`Options`}>{options.join(' · ')}</Fact> : null}
      {description.trim() === '' ? null : <Fact label={t`Note about it`}>{description}</Fact>}
      <Instructions text={instructions} />
    </View>
  )
}
