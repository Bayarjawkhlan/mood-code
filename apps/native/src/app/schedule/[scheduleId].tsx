import { useCallback, useEffect, useState } from 'react'

import { FlatList, Pressable, RefreshControl, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { ScheduleRunView } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircleFace } from '@/components/glass'
import { Icon } from '@/components/icon'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { ScheduleMenu } from '@/features/schedules/schedule-menu'
import { formatDuration, historyKey, runDurationMs, runStatusText } from '@/features/schedules/utils'
import { useNow } from '@/lib/use-now'
import { useConnection } from '@/stores/connection'
import { patchSchedule, setScheduleHistory, useSchedule, useSchedules } from '@/stores/schedules'
import { useTheme } from '@/theme/use-theme'

function RunRow({ run, now }: { run: ScheduleRunView; now: number }) {
  const theme = useTheme()
  const { t, i18n } = useLingui()
  const date = new Intl.DateTimeFormat(i18n.locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(run.startedAt)
  const status = runStatusText(t, run)
  const duration = run.status === 'skipped' ? null : formatDuration(t, runDurationMs(run, now))
  const color = run.needsYou
    ? theme.warning
    : run.status === 'failed'
      ? theme.danger
      : run.status === 'running'
        ? theme.working
        : theme.textSecondary
  const environment = run.environmentName
  const detail = [run.late ? t`Ran late` : null, run.reason, environment ? t`on ${environment}` : null].filter(
    (part): part is string => Boolean(part)
  )
  const threadId = run.threadId
  return (
    <Pressable
      disabled={threadId === null}
      onPress={() => {
        if (threadId) router.push({ pathname: '/thread/[threadId]', params: { threadId } })
      }}
      accessibilityRole='button'
      accessibilityLabel={duration ? t`${date}, ${status}, ${duration}` : t`${date}, ${status}`}
      accessibilityHint={threadId ? t`Opens the run` : undefined}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.surfaceGroup : theme.background })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 17, paddingRight: 14, gap: 10 }}>
        <View style={{ flex: 1, paddingVertical: 13, gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Txt weight='medium' numberOfLines={1} style={{ flex: 1 }}>
              {date}
            </Txt>
            {duration ? (
              <Txt variant='small' tone='secondary' style={{ fontVariant: ['tabular-nums'] }}>
                {duration}
              </Txt>
            ) : null}
          </View>
          <Txt variant='small' color={color} numberOfLines={2}>
            {detail.length > 0 ? `${status} · ${detail.join(' · ')}` : status}
          </Txt>
        </View>
        {threadId ? <Icon name='chevronRight' size={13} color={theme.textTertiary} weight='semibold' /> : null}
      </View>
      <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 17 }} />
    </Pressable>
  )
}

export default function ScheduleHistoryScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { t } = useLingui()
  const { scheduleId } = useLocalSearchParams<{ scheduleId: string }>()
  const now = useNow(30_000)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const schedule = useSchedule(scheduleId)
  const runs = useSchedules((state) => state.runs[scheduleId])
  const [failure, setFailure] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const key = schedule ? historyKey(schedule) : null
  const unread = schedule?.unread === true

  const load = useCallback(
    () =>
      request({ type: 'getScheduleHistory', scheduleId })
        .then((result) => {
          setScheduleHistory(result.schedule, result.runs)
          setFailure(null)
        })
        .catch((error: unknown) => setFailure(errorMessage(error))),
    [scheduleId]
  )

  useEffect(() => {
    if (connected) void load()
  }, [connected, load, key])

  useEffect(() => {
    if (!connected || !unread) return
    patchSchedule(scheduleId, { unread: false })
    void request({ type: 'markScheduleRead', scheduleId }).catch(() => undefined)
  }, [connected, unread, scheduleId])

  const refresh = async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  const empty = () => {
    if (failure && !runs)
      return (
        <StateView
          title={t`Could not load the History`}
          message={failure}
          action={{ label: t`Try again`, onPress: () => void load() }}
        />
      )
    if (!runs) return <StateView loading message={connected ? t`Loading the History…` : t`Waiting for the desktop…`} />
    return <StateView title={t`No runs yet`} message={t`Run it now from the menu to try it.`} />
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <FlatList
        data={runs ?? []}
        keyExtractor={(run) => run.id}
        ListEmptyComponent={<View style={{ height: 420 }}>{empty()}</View>}
        contentContainerStyle={{ paddingTop: headerInset, paddingBottom: insets.bottom + 24 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={theme.textSecondary}
            progressViewOffset={headerInset}
          />
        }
        renderItem={({ item }) => <RunRow run={item} now={now} />}
      />
      <ScreenHeader
        title={schedule?.name ?? t`Automation`}
        subtitle={t`History`}
        right={
          schedule ? (
            <ScheduleMenu schedule={schedule}>
              <View accessible accessibilityRole='button' accessibilityLabel={t`Automation actions`}>
                <GlassCircleFace icon='ellipsis' />
              </View>
            </ScheduleMenu>
          ) : undefined
        }
      />
    </View>
  )
}
