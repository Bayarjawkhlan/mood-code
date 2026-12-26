import { useCallback, useEffect, useState } from 'react'

import { FlatList, Pressable, RefreshControl, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_AUTOMATIONS, type ScheduleRunView } from '@mood-code/protocol'
import { RequestError } from '@mood-code/protocol/client'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircle, GlassCircleFace } from '@/components/glass'
import { Icon } from '@/components/icon'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { AutomationAbout } from '@/features/automations/about'
import { loadAutomation } from '@/features/automations/actions'
import { SectionTitle } from '@/features/bots/parts'
import { ScheduleMenu, openEditor } from '@/features/schedules/schedule-menu'
import { formatDuration, historyKey, runDurationMs, runStatusText } from '@/features/schedules/utils'
import { openThread } from '@/lib/open-thread'
import { useNow } from '@/lib/use-now'
import { useCapability, useConnection } from '@/stores/connection'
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
        if (threadId) openThread(threadId)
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
  const canEdit = useCapability(CAPABILITY_AUTOMATIONS)
  const detail = useSchedules((state) => state.details[scheduleId])
  const allPaused = useSchedules((state) => state.allPaused)
  const [failure, setFailure] = useState<string | null>(null)
  const [aboutError, setAboutError] = useState<string | null>(null)
  const [isGone, setGone] = useState(false)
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
        .catch((error: unknown) => {
          if (error instanceof RequestError && error.code === 'notFound') setGone(true)
          else setFailure(errorMessage(error))
        }),
    [scheduleId]
  )

  const loadAbout = useCallback(
    () =>
      loadAutomation(scheduleId).then(
        () => setAboutError(null),
        (error: unknown) => {
          if (!(error instanceof RequestError && error.code === 'notFound')) setAboutError(errorMessage(error))
        }
      ),
    [scheduleId]
  )

  useEffect(() => {
    if (connected) void load()
  }, [connected, load, key])

  // The list carries every change of an automation in its row, so a changed row means that the rest is old too.
  const row = schedule ? JSON.stringify([schedule, allPaused]) : null
  useEffect(() => {
    if (connected && canEdit) void loadAbout()
  }, [canEdit, connected, loadAbout, row])

  useEffect(() => {
    if (!connected || !unread) return
    patchSchedule(scheduleId, { unread: false })
    void request({ type: 'markScheduleRead', scheduleId }).catch(() => undefined)
  }, [connected, unread, scheduleId])

  const refresh = async () => {
    setRefreshing(true)
    await Promise.all([load(), canEdit ? loadAbout() : null])
    setRefreshing(false)
  }

  if (isGone && !schedule)
    return (
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        <StateView title={t`This automation is gone`} message={t`It was deleted.`} />
        <ScreenHeader title={t`Automation`} />
      </View>
    )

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
        ListHeaderComponent={
          canEdit ? (
            <>
              <AutomationAbout detail={detail} error={aboutError} onRetry={() => void loadAbout()} />
              <SectionTitle title={t`Runs`} count={runs?.length} />
            </>
          ) : undefined
        }
        ListEmptyComponent={<View style={{ height: canEdit ? 220 : 420 }}>{empty()}</View>}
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
        subtitle={canEdit ? t`Automation` : t`History`}
        right={
          schedule ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {canEdit ? (
                <GlassCircle
                  icon='pencil'
                  label={t`Edit`}
                  disabled={!connected}
                  onPress={() => openEditor(scheduleId)}
                />
              ) : null}
              <ScheduleMenu schedule={schedule} detail={detail} onDeleted={() => router.back()}>
                <View accessible accessibilityRole='button' accessibilityLabel={t`Automation actions`}>
                  <GlassCircleFace icon='ellipsis' />
                </View>
              </ScheduleMenu>
            </View>
          ) : undefined
        }
      />
    </View>
  )
}
