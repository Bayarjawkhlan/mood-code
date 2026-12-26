import { useCallback, useEffect, useRef, useState } from 'react'

import { ActivityIndicator, ScrollView, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { JobLook, JobLookAction } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { GlassCircle } from '@/components/glass'
import { SheetHeader } from '@/components/sheet-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { SLOW_TIMEOUT_MS } from '@/connection/once'
import { errorMessage, request } from '@/connection/session'
import { Banner } from '@/features/bots/parts'
import { act } from '@/features/jobs/actions'
import { JobAsked } from '@/features/jobs/asked'
import { CheckInputs } from '@/features/jobs/check-inputs'
import { type LookButton, lookButtons, lookLines, lossOf, proofOf } from '@/features/jobs/look'
import { Box, CommitLines, FileNames, JobNames, LookLines, ProofBox } from '@/features/jobs/look-parts'
import { useJobDetail } from '@/features/jobs/use-job'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { useConnection } from '@/stores/connection'
import { setPendingLook, useJobCard, useJobs } from '@/stores/jobs'
import { useTheme } from '@/theme/use-theme'

function Facts({ look }: { look: JobLook }) {
  const { t } = useLingui()
  const { facts } = look
  const loss = lossOf(look)
  const proof = proofOf(look)
  return (
    <>
      {facts.action === 'start' ? <JobAsked askedBy={facts.askedBy} textBy={facts.textBy} /> : null}
      {facts.action === 'merge' && facts.conflicts.length > 0 ? (
        <Box title={t`Files in conflict`}>
          <FileNames files={facts.conflicts} />
        </Box>
      ) : null}
      {proof ? <ProofBox proof={proof} commits={facts.action === 'merge' ? facts.commits : undefined} /> : null}
      {loss && loss.commitCount > 0 ? (
        <Box title={t`Commits that are only on ${loss.branch}`}>
          <CommitLines commits={loss.commits} total={loss.commitCount} />
        </Box>
      ) : null}
      {facts.action === 'delete' && facts.waiting.length > 0 ? (
        <Box title={t`These jobs wait for it`}>
          <JobNames jobs={facts.waiting} />
        </Box>
      ) : null}
    </>
  )
}

export default function JobLookSheet() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const { jobId, action } = useLocalSearchParams<{ jobId: string; action: JobLookAction }>()
  const card = useJobCard(jobId)
  const detail = useJobDetail(action === 'takeAsIs' ? jobId : undefined)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [look, setLook] = useState<JobLook | null>(() => useJobs.getState().pendingLook)
  const [error, setError] = useState<string | null>(null)
  const [isChanged, setChanged] = useState(false)
  const [sending, setSending] = useState<string | null>(null)
  // State lands a render later, and a second tap can come before it.
  const busy = useRef(false)
  const given = useRef(look !== null)

  const ask = useCallback(async () => {
    setError(null)
    setLook(null)
    try {
      setLook((await request({ type: 'previewJob', jobId, action }, SLOW_TIMEOUT_MS)).look)
    } catch (failure) {
      setError(errorMessage(failure))
    }
  }, [jobId, action])

  useEffect(() => {
    if (given.current) setPendingLook(null)
    else void ask()
  }, [ask])

  const answer = async (button: LookButton) => {
    if (busy.current) return
    busy.current = true
    setSending(button.key)
    const isSure = button.identity === undefined || (await confirmIdentity(t(button.identity)))
    const outcome = isSure ? await act(jobId, button.act) : null
    busy.current = false
    setSending(null)
    if (outcome === 'done') return router.back()
    // Whatever failed, the look may be old now.
    if (outcome === 'failed') return void ask()
    if (outcome === null) return
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
    setChanged(true)
    setLook(outcome.look)
  }

  const header = (
    <SheetHeader
      title={t({ message: 'Job', context: 'jobs' })}
      left={<GlassCircle icon='close' label={t`Cancel`} onPress={() => router.back()} />}
    />
  )

  if (!look)
    return (
      <View style={{ flex: 1 }}>
        {header}
        {error === null ? (
          <StateView loading message={t`Looking at the job…`} />
        ) : (
          <StateView
            title={t`Could not look at the job`}
            message={error}
            action={{ label: t`Try again`, onPress: () => void ask() }}
          />
        )}
      </View>
    )

  const buttons = lookButtons(look)
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      {header}
      <View style={{ paddingHorizontal: 20, gap: 16 }}>
        {isChanged ? (
          <Banner icon='warning'>{t`Something changed since you looked, so nothing was done. Look again.`}</Banner>
        ) : null}
        <View style={{ gap: 4 }}>
          {card && !look.title.includes(card.title) ? (
            <Txt variant='meta' tone='secondary' showsHidden numberOfLines={2}>
              {card.title}
            </Txt>
          ) : null}
          <Txt variant='stateTitle' weight='semibold' showsHidden accessibilityRole='header'>
            {look.title}
          </Txt>
        </View>
        {action === 'takeAsIs' && detail?.reasonText ? (
          <Txt color={theme.warn} selectable showsHidden>
            {detail.reasonText}
          </Txt>
        ) : null}
        <LookLines lines={lookLines(look)} />
        {action === 'takeAsIs' && detail?.check ? <CheckInputs inputs={detail.check.inputs} /> : null}
        <Facts look={look} />
        {buttons.length === 0 ? (
          <Txt variant='meta' tone='secondary'>{t`Nothing can be done here as it is now.`}</Txt>
        ) : (
          <View style={{ gap: 14, paddingTop: 4 }}>
            {buttons.map((button) => (
              <View key={button.key} style={{ gap: 4 }}>
                {button.detail ? (
                  <Txt variant='meta' tone='secondary'>
                    {typeof button.detail === 'string' ? button.detail : t(button.detail)}
                  </Txt>
                ) : null}
                <Button
                  label={t(button.label)}
                  kind={button.kind}
                  grow
                  disabled={!connected || sending !== null}
                  onPress={() => void answer(button)}
                />
              </View>
            ))}
          </View>
        )}
        {sending !== null ? <ActivityIndicator color={theme.textSecondary} /> : null}
      </View>
    </ScrollView>
  )
}
