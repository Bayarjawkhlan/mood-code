import { useCallback, useState } from 'react'

import { RefreshControl, ScrollView, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircle, GlassCircleFace } from '@/components/glass'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { loadJob } from '@/connection/sync'
import { SectionTitle } from '@/features/bots/parts'
import { JobAbout, JobText, JobTimeline } from '@/features/jobs/about'
import { Attention } from '@/features/jobs/attention'
import { JobChanges } from '@/features/jobs/changes'
import { JobMenu } from '@/features/jobs/job-menu'
import { MonoBox } from '@/features/jobs/mono-box'
import { Result } from '@/features/jobs/result'
import { useJobDetail } from '@/features/jobs/use-job'
import { NOTES_BAR_HEIGHT, NotesBar } from '@/features/notes/notes-bar'
import { OfflineBanner } from '@/features/pairing/offline-banner'
import { openThread } from '@/lib/open-thread'
import { useNow } from '@/lib/use-now'
import { useConnection } from '@/stores/connection'
import { useJobCard, useJobs } from '@/stores/jobs'
import { jobNotesKey } from '@/stores/notes'
import { useThreads } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

const OUTPUT_LINES = 12

export default function JobScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const now = useNow(30_000)
  const { jobId } = useLocalSearchParams<{ jobId: string }>()
  const detail = useJobDetail(jobId)
  const card = useJobCard(jobId)
  const error = useJobs((state) => state.detailErrors[jobId])
  const isGone = useJobs((state) => state.gone[jobId] === true)
  const isDeletedHere = useJobs((state) => state.deletedHere === jobId)
  const project = useThreads((state) => state.projects.find((one) => one.id === card?.projectId))
  const statusKind = useConnection((state) => state.status.kind)
  const [refreshing, setRefreshing] = useState(false)

  // The sheet that asked closes first; only then this screen may go.
  useFocusEffect(
    useCallback(() => {
      if (isDeletedHere && router.canGoBack()) router.back()
    }, [isDeletedHere])
  )

  const refresh = async () => {
    setRefreshing(true)
    await loadJob(jobId)
    setRefreshing(false)
  }

  const body = () => {
    if (isGone)
      return (
        <StateView
          title={t`This job is gone`}
          message={t`It is no longer on the board.`}
          action={{ label: t`Open the board`, onPress: () => router.dismissTo('/jobs') }}
        />
      )
    if (!detail)
      return error ? (
        <StateView
          title={t`Could not load the job`}
          message={error}
          action={{ label: t`Try again`, onPress: () => void refresh() }}
        />
      ) : (
        <StateView loading message={statusKind === 'offline' ? t`Waiting for the desktop…` : t`Loading the job…`} />
      )
    const canNote = detail.card.actions.includes('askChanges')
    const { agent, model } = detail.card
    const usual = model ?? agent
    return (
      <>
        <ScrollView
          contentContainerStyle={{
            paddingTop: headerInset + 14,
            paddingBottom: insets.bottom + (canNote ? NOTES_BAR_HEIGHT + 40 : 28)
          }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void refresh()}
              tintColor={theme.textSecondary}
              progressViewOffset={headerInset}
            />
          }
        >
          <OfflineBanner />
          <Txt
            variant='stateTitle'
            weight='semibold'
            selectable
            accessibilityRole='header'
            style={{ paddingHorizontal: 17, paddingBottom: 14 }}
          >
            {detail.card.title}
          </Txt>
          <Attention detail={detail} />
          {detail.problemOutput ? (
            <>
              <SectionTitle title={t`What it said`} />
              <View style={{ paddingHorizontal: 17 }}>
                <MonoBox text={detail.problemOutput} lines={OUTPUT_LINES} />
              </View>
            </>
          ) : null}
          <Result detail={detail} now={now} />
          {detail.hasChanges ? <JobChanges detail={detail} /> : null}
          <JobText detail={detail} />
          <JobAbout detail={detail} project={project} modelText={usual === '' ? null : usual} now={now} />
          <JobTimeline detail={detail} now={now} />
        </ScrollView>
        {canNote ? (
          <View style={{ position: 'absolute', left: 13, right: 13, bottom: Math.max(insets.bottom, 12) }}>
            <NotesBar threadId={jobNotesKey(jobId)} />
          </View>
        ) : null}
      </>
    )
  }

  const place = card ? `${project?.name ?? t`No project`} · ${card.kindLabel}` : undefined
  const threadId = card?.threadId ?? null
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {isGone || !detail ? <View style={{ flex: 1, paddingTop: headerInset }}>{body()}</View> : body()}
      <ScreenHeader
        title={card?.title ?? t`Job`}
        subtitle={place}
        right={
          card && !isGone ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {threadId === null ? null : (
                <GlassCircle icon='bubble' label={t`Open its thread`} onPress={() => openThread(threadId)} />
              )}
              <JobMenu card={card} onScreen>
                <View accessible accessibilityRole='button' accessibilityLabel={t`More for this job`}>
                  <GlassCircleFace icon='ellipsis' />
                </View>
              </JobMenu>
            </View>
          ) : undefined
        }
      />
    </View>
  )
}
