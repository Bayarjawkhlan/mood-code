import { memo, useCallback, useState } from 'react'

import { FlatList, Pressable, RefreshControl, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_SCHEDULES, type ScheduleView } from '@mood-code/protocol'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCapsule } from '@/components/glass'
import { Icon } from '@/components/icon'
import { StateView } from '@/components/state-view'
import { StatusCapsule } from '@/components/status-capsule'
import { Txt } from '@/components/text'
import { Wordmark } from '@/components/wordmark'
import { reconnectNow } from '@/connection/session'
import { refreshSchedules } from '@/connection/sync'
import { OfflineBanner } from '@/features/pairing/offline-banner'
import { ScheduleMenu } from '@/features/schedules/schedule-menu'
import { runStatusText } from '@/features/schedules/utils'
import { TAB_BAR_HEIGHT } from '@/lib/tab-bar'
import { relativeTime, untilTime } from '@/lib/time'
import { useNow } from '@/lib/use-now'
import { useCapability, useConnection } from '@/stores/connection'
import { useSchedules } from '@/stores/schedules'
import { useTheme } from '@/theme/use-theme'

const ScheduleRow = memo(function ScheduleRow({ schedule, now }: { schedule: ScheduleView; now: number }) {
  const theme = useTheme()
  const { t } = useLingui()
  const name = schedule.name
  const next = schedule.nextRunAt === null ? null : untilTime(t, schedule.nextRunAt, now)
  const when = !schedule.enabled ? t`Paused` : next ? t`Next run in ${next}` : t`Runs only when started`
  const lastRun = schedule.lastRun
  const lastStatus = lastRun ? runStatusText(t, lastRun) : null
  const lastAge = lastRun ? relativeTime(t, lastRun.startedAt, now) : null
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/schedule/[scheduleId]', params: { scheduleId: schedule.id } })}
      accessibilityRole='button'
      accessibilityLabel={schedule.unread ? t`${name}, new run` : name}
      accessibilityHint={t`Opens its History`}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.surfaceGroup : theme.background })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 17, paddingRight: 12, gap: 10 }}>
        <View style={{ flex: 1, paddingVertical: 14, gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {schedule.unread ? (
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.tint }} />
            ) : null}
            <Txt variant='rowTitle' weight='medium' numberOfLines={1} style={{ flex: 1 }}>
              {name}
            </Txt>
            <Txt variant='meta' weight='medium' color={schedule.enabled ? theme.success : theme.textSecondary}>
              {schedule.enabled ? t`Active` : t`Paused`}
            </Txt>
          </View>
          <Txt variant='small' tone='secondary' numberOfLines={1}>
            {lastStatus && lastAge ? t`${when} · Last run ${lastStatus}, ${lastAge}` : when}
          </Txt>
        </View>
        <ScheduleMenu schedule={schedule}>
          <View
            accessible
            accessibilityRole='button'
            accessibilityLabel={t`Automation actions`}
            style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name='ellipsis' size={18} color={theme.textSecondary} />
          </View>
        </ScheduleMenu>
      </View>
      <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 17 }} />
    </Pressable>
  )
})

export default function SchedulesScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const now = useNow(30_000)
  const supported = useCapability(CAPABILITY_SCHEDULES)
  const statusKind = useConnection((state) => state.status.kind)
  const schedules = useSchedules((state) => state.schedules)
  const [refreshing, setRefreshing] = useState(false)

  const refresh = useCallback(async () => {
    setRefreshing(true)
    if (statusKind === 'offline') reconnectNow()
    await refreshSchedules().catch(() => undefined)
    setRefreshing(false)
  }, [statusKind])

  const header = (
    <View style={{ paddingTop: insets.top + 8, paddingBottom: 6 }}>
      <View style={{ height: 52, flexDirection: 'row', alignItems: 'center', paddingLeft: 17, paddingRight: 16 }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Wordmark />
          <StatusCapsule onPress={() => router.push('/settings')} />
        </View>
        <GlassCapsule buttons={[{ icon: 'settings', label: t`Settings`, onPress: () => router.push('/settings') }]} />
      </View>
      <OfflineBanner />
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
    return (
      <StateView
        title={t`No automations yet`}
        message={t`Automations are made on the desktop, in its Automations page. They show here to watch and run.`}
      />
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <FlatList
        data={schedules ?? []}
        keyExtractor={(schedule) => schedule.id}
        ListHeaderComponent={header}
        ListEmptyComponent={<View style={{ height: 420 }}>{empty()}</View>}
        contentContainerStyle={{ paddingBottom: insets.bottom + TAB_BAR_HEIGHT + 24 }}
        refreshControl={
          supported ? (
            <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.textSecondary} />
          ) : undefined
        }
        renderItem={({ item }) => <ScheduleRow schedule={item} now={now} />}
      />
    </View>
  )
}
