import { memo, useCallback, useState } from 'react'

import { FlatList, Pressable, RefreshControl, View } from 'react-native'

import { MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import {
  type AutomationBotTrigger,
  CAPABILITY_AUTOMATIONS,
  CAPABILITY_SCHEDULES,
  type ScheduleView
} from '@mood-code/protocol'
import { router, useFocusEffect } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { GlassCircle, GlassCircleFace } from '@/components/glass'
import { Icon } from '@/components/icon'
import { NativeSwitch } from '@/components/native-controls'
import { ProjectIcon } from '@/components/project-icon'
import { StateView } from '@/components/state-view'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { reconnectNow } from '@/connection/session'
import { refreshSchedules } from '@/connection/sync'
import { setAllPaused } from '@/features/automations/actions'
import { Row, SectionTitle } from '@/features/bots/parts'
import { useTriggerState } from '@/features/bots/triggers'
import { PageHeader } from '@/features/drawer/page-header'
import { OfflineBanner } from '@/features/pairing/offline-banner'
import { ScheduleMenu } from '@/features/schedules/schedule-menu'
import { runStatusText } from '@/features/schedules/utils'
import { openBot } from '@/lib/open-thread'
import { relativeTime, untilTime } from '@/lib/time'
import { useNow } from '@/lib/use-now'
import { useBot } from '@/stores/bots'
import { useCapability, useConnection } from '@/stores/connection'
import { useSchedules } from '@/stores/schedules'
import { useProject } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

const newAutomation = () => router.push('/automation-editor')
const fromTemplate = () => router.push('/automation-templates')

type RowProps = { schedule: ScheduleView; now: number; allPaused: boolean }

const ScheduleRow = memo(function ScheduleRow({ schedule, now, allPaused }: RowProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const { name, enabled, lastRun, when, problem } = schedule
  const project = useProject(schedule.projectId)
  const next = schedule.nextRunAt === null ? null : untilTime(t, schedule.nextRunAt, now)
  const upcoming = !enabled
    ? t`Paused`
    : allPaused
      ? t`Held back`
      : next
        ? t`Next run in ${next}`
        : when === undefined
          ? t`Runs only when started`
          : null
  const lastStatus = lastRun ? runStatusText(t, lastRun) : null
  const lastAge = lastRun ? relativeTime(t, lastRun.startedAt, now) : null
  const lastBad = lastRun !== null && (lastRun.needsYou || lastRun.status === 'failed')
  const last = lastStatus && lastAge ? t`Last run: ${lastStatus}, ${lastAge}` : null
  const quiet = !enabled || allPaused
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/schedule/[scheduleId]', params: { scheduleId: schedule.id } })}
      accessibilityRole='button'
      accessibilityLabel={[schedule.unread ? t`${name}, new run` : name, when, upcoming, last, problem]
        .filter(Boolean)
        .join(', ')}
      accessibilityHint={t`Opens the automation`}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.surfaceGroup : theme.background })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 17, paddingRight: 8, gap: 6 }}>
        <View style={{ flex: 1, paddingVertical: 13, gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {schedule.unread ? <StatusRing state='doneUnread' size={10} decorative /> : null}
            <Txt
              variant='rowTitle'
              weight='medium'
              tone={quiet ? 'secondary' : 'primary'}
              numberOfLines={2}
              style={{ flexShrink: 1 }}
            >
              {name}
            </Txt>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {project ? <ProjectIcon project={project} size={14} /> : null}
            <Txt variant='small' tone='secondary' numberOfLines={2} style={{ flexShrink: 1 }}>
              {[when, upcoming].filter(Boolean).join(' · ')}
            </Txt>
          </View>
          {last ? (
            <Txt
              variant='caption'
              color={lastBad ? (lastRun.needsYou ? theme.warn : theme.danger) : theme.textSecondary}
            >
              {last}
            </Txt>
          ) : null}
          {problem ? (
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Icon name='warning' size={13} color={theme.warn} style={{ marginTop: 2 }} />
              <Txt variant='caption' color={theme.warn} style={{ flex: 1 }}>
                {problem}
              </Txt>
            </View>
          ) : null}
        </View>
        <ScheduleMenu schedule={schedule}>
          <View
            accessible
            accessibilityRole='button'
            accessibilityLabel={t`Automation actions`}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name='ellipsis' size={18} color={theme.textSecondary} />
          </View>
        </ScheduleMenu>
      </View>
      <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 17 }} />
    </Pressable>
  )
})

function BotTriggerRow({ item, now }: { item: AutomationBotTrigger; now: number }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { botId, botName, trigger } = item
  const bot = useBot(botId)
  const { next, last } = useTriggerState(trigger, bot?.paused ?? false, now)
  return (
    <Row
      leading={
        <Icon
          name={trigger.kind === 'github' ? 'pullRequest' : 'clock'}
          size={16}
          color={trigger.enabled ? theme.text : theme.textSecondary}
        />
      }
      title={trigger.name}
      quiet={!trigger.enabled}
      detail={`${botName} · ${trigger.when}`}
      note={last ? `${next} · ${last}` : next}
      noteColor={trigger.lastRun?.status === 'failed' ? theme.danger : undefined}
      hint={t`Opens the bot`}
      trailing={<Icon name='chevronRight' size={13} color={theme.chevron} weight='semibold' />}
      onPress={() => openBot(botId)}
    />
  )
}

export default function SchedulesScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const now = useNow(30_000)
  const supported = useCapability(CAPABILITY_SCHEDULES)
  const canEdit = useCapability(CAPABILITY_AUTOMATIONS)
  const statusKind = useConnection((state) => state.status.kind)
  const schedules = useSchedules((state) => state.schedules)
  const allPaused = useSchedules((state) => state.allPaused)
  const botTriggers = useSchedules((state) => state.botTriggers)
  const [refreshing, setRefreshing] = useState(false)
  const connected = statusKind === 'connected'

  // No event says that a bot's trigger changed.
  useFocusEffect(
    useCallback(() => {
      if (connected && canEdit) void refreshSchedules().catch(() => undefined)
    }, [connected, canEdit])
  )

  const refresh = useCallback(async () => {
    setRefreshing(true)
    if (statusKind === 'offline') reconnectNow()
    await refreshSchedules().catch(() => undefined)
    setRefreshing(false)
  }, [statusKind])

  const addMenu = canEdit ? (
    <MenuView
      title={t`New automation`}
      actions={[
        { id: 'empty', title: t`Empty automation`, image: 'square.and.pencil', attributes: { disabled: !connected } },
        { id: 'template', title: t`From a template`, image: 'square.grid.2x2', attributes: { disabled: !connected } }
      ]}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => (nativeEvent.event === 'template' ? fromTemplate() : newAutomation())}
    >
      <View accessible accessibilityRole='button' accessibilityLabel={t`New automation`}>
        <GlassCircleFace icon='plus' />
      </View>
    </MenuView>
  ) : (
    <GlassCircle icon='compose' label={t`New thread`} onPress={() => router.push('/new-thread')} />
  )

  const count = schedules?.length ?? 0
  const header = (
    <View style={{ paddingTop: insets.top + 8, paddingBottom: 6 }}>
      <PageHeader title={t`Automations`} right={addMenu} />
      <OfflineBanner />
      {canEdit && count > 0 ? (
        <View
          style={{
            minHeight: 60,
            marginTop: 8,
            paddingLeft: 17,
            paddingRight: 17,
            paddingVertical: 8,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12
          }}
        >
          <View style={{ flex: 1, gap: 1 }}>
            <Txt variant='meta' weight='medium'>
              {t`Pause all automations`}
            </Txt>
            <Txt variant='caption' color={allPaused ? theme.warn : theme.textSecondary}>
              {allPaused ? t`Nothing starts by itself until you turn this off.` : t`Nothing is held back.`}
            </Txt>
          </View>
          <NativeSwitch
            label={t`Pause all automations`}
            value={allPaused}
            disabled={!connected}
            onValueChange={(paused) => void setAllPaused(paused)}
          />
        </View>
      ) : null}
    </View>
  )

  const empty = () => {
    if (!supported)
      return (
        <StateView
          title={t`Automations need a newer desktop app`}
          message={t`Update Mood Code on the computer to see its automations here.`}
        />
      )
    if (!schedules)
      return (
        <StateView loading message={statusKind === 'offline' ? t`Waiting for the desktop…` : t`Loading automations…`} />
      )
    if (!canEdit)
      return (
        <StateView
          title={t`No automations yet`}
          message={t`Automations are made on the desktop, in its Automations page. They show here to watch and run.`}
        />
      )
    return (
      <StateView
        title={t`No automations yet`}
        message={t`An automation starts an agent by itself: at a time, when something happens on GitHub, or after another one.`}
      >
        <View style={{ alignSelf: 'stretch' }}>
          <Button label={t`From a template`} kind='primary' grow disabled={!connected} onPress={fromTemplate} />
          <Button label={t`Empty automation`} grow disabled={!connected} onPress={newAutomation} />
        </View>
      </StateView>
    )
  }

  const footer =
    canEdit && botTriggers.length > 0 ? (
      <View style={{ paddingTop: 10 }}>
        <SectionTitle title={t`From your bots`} count={botTriggers.length} />
        {botTriggers.map((item) => (
          <BotTriggerRow key={`${item.botId} ${item.trigger.id}`} item={item} now={now} />
        ))}
      </View>
    ) : undefined

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <FlatList
        data={schedules ?? []}
        keyExtractor={(schedule) => schedule.id}
        ListHeaderComponent={header}
        ListEmptyComponent={<View style={{ height: 420 }}>{empty()}</View>}
        ListFooterComponent={footer}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={
          supported ? (
            <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.textSecondary} />
          ) : undefined
        }
        renderItem={({ item }) => <ScheduleRow schedule={item} now={now} allPaused={allPaused} />}
      />
    </View>
  )
}
