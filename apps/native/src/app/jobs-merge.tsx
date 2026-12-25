import { useCallback, useEffect, useState } from 'react'

import { ScrollView, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { JobMergeLine, JobsMergeLook } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { SLOW_TIMEOUT_MS } from '@/connection/once'
import { errorMessage, request } from '@/connection/session'
import { Banner } from '@/features/bots/parts'
import { Box, LookLines } from '@/features/jobs/look-parts'
import { tellFailure } from '@/features/jobs/request'
import { CancelHeader } from '@/features/jobs/sheet'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { useBusy } from '@/lib/use-busy'
import { showToast } from '@/stores/alerts'
import { useConnection } from '@/stores/connection'
import { useThreads } from '@/stores/threads'

function Lines({ lines }: { lines: readonly JobMergeLine[] }) {
  return (
    <>
      {lines.map(({ jobId, title, commit, text }) => (
        <View key={jobId} style={{ gap: 1 }}>
          <Txt variant='meta' showsHidden numberOfLines={2}>
            {title}
          </Txt>
          {text || commit ? (
            <Txt variant='caption' tone='secondary' showsHidden>
              {[commit?.slice(0, 7), text].filter(Boolean).join(' · ')}
            </Txt>
          ) : null}
        </View>
      ))}
    </>
  )
}

export default function JobsMergeSheet() {
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const { projectId, branch } = useLocalSearchParams<{ projectId: string; branch?: string }>()
  const project = useThreads((state) => state.projects.find((one) => one.id === projectId))
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [look, setLook] = useState<JobsMergeLook | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isChanged, setChanged] = useState(false)
  const [busy, run] = useBusy()

  const ask = useCallback(
    () =>
      request({ type: 'previewJobsMerge', projectId, ...(branch !== undefined && { branch }) }, SLOW_TIMEOUT_MS)
        .then((result) => setLook(result.look))
        .catch((failure: unknown) => setError(errorMessage(failure))),
    [projectId, branch]
  )

  useEffect(() => {
    void ask()
  }, [ask])

  const askAgain = () => {
    setError(null)
    setLook(null)
    return ask()
  }

  const merge = async () => {
    if (!look || !(await confirmIdentity(t`Merge the jobs`))) return
    try {
      const command = {
        type: 'mergeJobs' as const,
        projectId,
        ...(branch !== undefined && { branch }),
        lookId: look.id
      }
      const { done, look: next } = await request(command, SLOW_TIMEOUT_MS)
      if (done) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        showToast('success', project?.name ?? t`Jobs`, t`The merge has begun.`)
        router.back()
        return
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
      setChanged(true)
      if (next) setLook(next)
      else await askAgain()
    } catch (failure) {
      await tellFailure(t`Could not merge`, failure)
      await askAgain()
    }
  }

  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom + 24 }}>
      <CancelHeader title={project?.name ?? t`Merge`} />
      {look ? (
        <View style={{ paddingHorizontal: 20, gap: 16 }}>
          {isChanged ? (
            <Banner icon='warning'>{t`Something changed since you looked, so nothing was done. Look again.`}</Banner>
          ) : null}
          <Txt variant='stateTitle' weight='semibold' showsHidden accessibilityRole='header'>
            {look.title}
          </Txt>
          <LookLines lines={look.lines} />
          {look.going.length > 0 ? (
            <Box title={t`These go in`}>
              <Lines lines={look.going} />
            </Box>
          ) : null}
          {look.left.length > 0 ? (
            <Box title={t`These stay out`}>
              <Lines lines={look.left} />
            </Box>
          ) : null}
          {look.canMerge ? (
            <Button
              label={look.asIs ? t`Merge it anyway` : t`Merge`}
              kind={look.asIs ? 'destructive' : 'primary'}
              grow
              disabled={!connected || busy}
              onPress={() => run(merge)}
            />
          ) : (
            <Txt variant='meta' tone='secondary'>{t`Nothing can be done here as it is now.`}</Txt>
          )}
        </View>
      ) : error === null ? (
        <StateView loading message={t`Looking at the jobs…`} />
      ) : (
        <StateView
          title={t`Could not look at the merge`}
          message={error}
          action={{ label: t`Try again`, onPress: () => void askAgain() }}
        />
      )}
    </ScrollView>
  )
}
